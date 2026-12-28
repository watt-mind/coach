import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Prisma } from '@prisma/client'
import { UnrecoverableError, type Job } from 'bullmq'
import * as Sentry from '@sentry/node'
import {
  buildWebhookJob,
  claimPendingWebhookLogs,
  createStaleWebhookRecovery,
  createWebhookFailureTracker,
  createWebhookPollScheduler,
  createWebhookPoller,
  drainClaimedWebhookLogs,
  ensureWebhookLog,
  formatMemoryUsage,
  handleMainTaskFailure,
  MAX_WEBHOOK_RECOVERIES,
  processIntervalsBulkJob,
  processIntervalsWebhookJob,
  processMainTaskJob,
  processPolarWebhookJob,
  queueGarminAdminRetry,
  registerScheduledTasks,
  releaseClaimedWebhookLog,
  resolveScheduledJobTimestamp,
  STALE_WEBHOOK_MIN_AGE_MS,
  WEBHOOK_CLAIM_ESCALATION_THRESHOLD,
  WEBHOOK_ENQUEUE_TIMEOUT_MS,
  WEBHOOK_ESCALATION_REPEAT,
  WEBHOOK_POLL_BATCH_SIZE,
  WEBHOOK_POLL_DISCONNECTED_INTERVAL_MS,
  WEBHOOK_POLL_FALLBACK_INTERVAL_MS,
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

const {
  dispatchTask,
  executeRaw,
  findIntegration,
  findIntegrations,
  findLogs,
  finishQueuedWebhook,
  logWebhookRequest,
  markUserRedisRunInactive,
  processIntervalsEvent,
  publishRunUpdate,
  recordUserRedisRun,
  updateWebhookStatus
} = vi.hoisted(() => ({
  executeRaw: vi.fn(),
  findLogs: vi.fn(),
  finishQueuedWebhook: vi.fn(),
  logWebhookRequest: vi.fn(),
  markUserRedisRunInactive: vi.fn().mockResolvedValue(undefined),
  processIntervalsEvent: vi.fn(),
  publishRunUpdate: vi.fn().mockResolvedValue(undefined),
  recordUserRedisRun: vi.fn().mockResolvedValue(undefined),
  dispatchTask: vi.fn(),
  findIntegration: vi.fn(),
  findIntegrations: vi.fn(),
  updateWebhookStatus: vi.fn()
}))
vi.mock('../../../server/utils/task-dispatcher', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  dispatchTask,
  markUserRedisRunInactive,
  recordUserRedisRun
}))
vi.mock('../../../server/utils/task-run-events', () => ({
  publishTaskRunUpdateEvent: publishRunUpdate
}))
vi.mock('../../../server/utils/quotas/run-usage', () => ({
  hasRetriedRunUsage: vi.fn(),
  releaseRunUsage: vi.fn(),
  releaseReportUsage: vi.fn(),
  releaseRecommendationUsage: vi.fn()
}))
vi.mock('../../../server/utils/webhook-logger', () => ({
  finishQueuedWebhook,
  logWebhookRequest,
  updateWebhookStatus,
  WEBHOOK_PENDING_SIGNAL: 'webhook_pending'
}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    $executeRaw: executeRaw,
    report: {
      updateMany: vi.fn(async () => ({ count: 1 })),
      deleteMany: vi.fn(),
      count: vi.fn(async () => 0)
    },
    activityRecommendation: {
      updateMany: vi.fn(async () => ({ count: 1 })),
      count: vi.fn(async () => 0)
    },
    workout: { updateMany: vi.fn() },
    wellness: { updateMany: vi.fn() },
    integration: { findFirst: findIntegration, findMany: findIntegrations },
    webhookLog: { findMany: findLogs }
  }
}))
vi.mock('../../../server/utils/services/intervalsService', () => ({
  IntervalsService: { processWebhookEvent: processIntervalsEvent }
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

  it('leaves out and removes the schedules in CW_DISABLED_SCHEDULES', async () => {
    vi.stubEnv('CW_DISABLED_SCHEDULES', ' weekly-summary-cron, no-such-cron,')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const definitions = ['weekly-summary-cron', 'proactive-alerts-cron'].map(
      (id) => ({ id, schedule: { cron: '20 * * * *' } }) as LoadedTaskDefinition
    )
    const queue = {
      getJobSchedulers: vi
        .fn()
        .mockResolvedValue(definitions.map(({ id }) => ({ key: `task-schedule:${id}` }))),
      removeJobScheduler: vi.fn(),
      upsertJobScheduler: vi.fn()
    }

    await expect(registerScheduledTasks(queue, definitions)).resolves.toBe(1)
    expect(queue.removeJobScheduler.mock.calls).toEqual([['task-schedule:weekly-summary-cron']])
    expect(queue.upsertJobScheduler.mock.calls.map(([id]) => id)).toEqual([
      'task-schedule:proactive-alerts-cron'
    ])
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('unknown schedule: no-such-cron'))

    warn.mockRestore()
    vi.unstubAllEnvs()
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
    const tracker = createWebhookFailureTracker({ onEscalate })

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
    const tracker = createWebhookFailureTracker({ onEscalate })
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
    const tracker = createWebhookFailureTracker({ onEscalate, threshold: 2 })

    // Simulate the 5s poll loop failing for a long time.
    for (let i = 0; i < 100; i++) tracker.recordFailure(new Error('broken'))

    expect(onEscalate).toHaveBeenCalledTimes(1)
    expect(tracker.consecutiveFailures).toBe(100)
  })

  it('re-arms after a recovery so a second outage escalates again', () => {
    const onEscalate = vi.fn()
    const tracker = createWebhookFailureTracker({ onEscalate, threshold: 2 })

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

describe('Webhook poller failures (CW-554)', () => {
  const captureException = vi.mocked(Sentry.captureException)
  const row = { id: 'log-1', provider: 'garmin', eventType: 'PUSH', payload: {} }
  const claim = vi.fn()
  const add = vi.fn()
  const release = vi.fn()
  const requestRestart = vi.fn()
  let poll: ReturnType<typeof createWebhookPoller>
  const pollTimes = async (times: number) => {
    for (let i = 0; i < times; i++) await poll()
  }

  beforeEach(() => {
    vi.stubEnv('SENTRY_DSN', 'https://key@example.com/1')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    captureException.mockReset()
    requestRestart.mockReset()
    claim.mockReset().mockResolvedValue([row])
    release.mockReset().mockResolvedValue(1)
    add.mockReset().mockRejectedValue(new Error('OOM command not allowed'))
    poll = createWebhookPoller({ $queryRaw: claim, $executeRaw: release }, { add }, requestRestart)
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('escalates an enqueue that keeps failing although the claims work', async () => {
    await pollTimes(WEBHOOK_CLAIM_ESCALATION_THRESHOLD - 1)
    expect(captureException).not.toHaveBeenCalled()

    await poll()
    expect(captureException).toHaveBeenCalledTimes(1)
    expect(captureException.mock.calls[0]).toEqual([
      expect.objectContaining({ message: 'OOM command not allowed' }),
      expect.objectContaining({
        level: 'fatal',
        tags: { worker: 'webhookPoller', failure: 'drain-enqueue' }
      })
    ])
    expect(requestRestart).not.toHaveBeenCalled()
  })

  it('escalates again after 100 more failures', async () => {
    await pollTimes(WEBHOOK_CLAIM_ESCALATION_THRESHOLD + WEBHOOK_ESCALATION_REPEAT - 1)
    expect(captureException).toHaveBeenCalledTimes(1)
    await poll()
    expect(captureException).toHaveBeenCalledTimes(2)
  })

  it('starts a new streak after a batch was queued, but not after an empty one', async () => {
    await pollTimes(WEBHOOK_CLAIM_ESCALATION_THRESHOLD - 1)
    claim.mockResolvedValueOnce([])
    await pollTimes(2)
    expect(captureException).toHaveBeenCalledTimes(1)

    add.mockResolvedValueOnce({})
    await pollTimes(WEBHOOK_CLAIM_ESCALATION_THRESHOLD)
    expect(captureException).toHaveBeenCalledTimes(1)
    await poll()
    expect(captureException).toHaveBeenCalledTimes(2)
  })

  it('requests a restart at the first lost Redis connection', async () => {
    const lost = Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })
    add.mockRejectedValue(lost)
    await poll()
    expect(requestRestart).toHaveBeenCalledExactlyOnceWith(expect.any(String), lost)
  })

  it('does not start a poll while one is running, and goes on after it', async () => {
    let accept = (_job: object) => {}
    add.mockReturnValueOnce(new Promise((resolve) => (accept = resolve)))
    const first = poll()
    await poll()
    expect(claim).toHaveBeenCalledTimes(1)

    accept({})
    await first
    await poll()
    expect(claim).toHaveBeenCalledTimes(2)
  })

  it('counts an enqueue without an answer as a failure and releases the row', async () => {
    vi.useFakeTimers()
    try {
      let accept = (_job: object) => {}
      add.mockImplementation(() => new Promise((resolve) => (accept = resolve)))
      for (let i = 0; i < WEBHOOK_CLAIM_ESCALATION_THRESHOLD; i++) {
        const run = poll()
        await vi.advanceTimersByTimeAsync(WEBHOOK_ENQUEUE_TIMEOUT_MS)
        await run
      }
      expect(release).toHaveBeenCalledTimes(WEBHOOK_CLAIM_ESCALATION_THRESHOLD)
      expect(captureException.mock.calls[0]![1]).toMatchObject({
        tags: { failure: 'drain-enqueue' }
      })

      // BullMQ ignores a job whose ID exists, so an enqueue that succeeds late is not doubled.
      accept({})
      expect(add.mock.calls.map(([, , options]) => options.jobId)).toEqual(
        Array(WEBHOOK_CLAIM_ESCALATION_THRESHOLD).fill('webhook-log-1')
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('names a database failover as a possible cause of a failing claim', async () => {
    claim.mockRejectedValue(new Error('the database system is starting up'))
    await pollTimes(WEBHOOK_CLAIM_ESCALATION_THRESHOLD)
    expect(captureException.mock.calls[0]![1]).toMatchObject({ tags: { failure: 'claim-query' } })
    const text = vi.mocked(console.error).mock.calls.flat().join(' ')
    expect(text).toContain('failing over')
    expect(text).not.toContain('not a transient error')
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

  it('retries Garmin and individual Intervals events without repeating bulk fan-out', async () => {
    const { client } = makeReleaseClient()
    const queue = { add: vi.fn(async (..._args: unknown[]) => ({}) as never) }
    const logs = makeLogs(3)
    logs[0]!.provider = 'garmin'
    logs[1]!.provider = logs[2]!.provider = 'intervals'
    logs[1]!.payload = { athlete_id: 'i1' }
    await drainClaimedWebhookLogs(client as any, queue, logs)
    const retry = { attempts: 5, backoff: { type: 'exponential', delay: 30_000 } }
    expect(queue.add.mock.calls.map((call) => call[2])).toEqual([
      { jobId: 'webhook-log-0', ...retry },
      { jobId: 'webhook-log-1', ...retry },
      { jobId: 'webhook-log-2' }
    ])
  })

  it('retries Strava jobs after 5 minutes and Garmin jobs after 30 seconds', async () => {
    const { client } = makeReleaseClient()
    const queue = { add: vi.fn(async (..._args: unknown[]) => ({}) as never) }
    const [strava, other, garmin] = makeLogs(3)
    other!.provider = 'resend'
    garmin!.provider = 'garmin'

    await drainClaimedWebhookLogs(client as any, queue, [strava!, other!, garmin!])

    expect(queue.add.mock.calls[0]![2]).toEqual({
      attempts: 5,
      backoff: { type: 'exponential', delay: 300_000 },
      jobId: 'webhook-log-0'
    })
    expect(queue.add.mock.calls[1]![2]).toEqual({ jobId: 'webhook-log-1' })
    expect(queue.add.mock.calls[2]![2]).toEqual({
      attempts: 5,
      backoff: { type: 'exponential', delay: 30_000 },
      jobId: 'webhook-log-2'
    })
  })

  it('releases the failing row AND the whole unenqueued remainder', async () => {
    // Regression: the batch is already flipped to QUEUED by the claim, and we
    // abandon the loop on error. Releasing only the row that threw stranded
    // every later row in QUEUED with no job.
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

describe('Webhook rows left without a job (CW-499)', () => {
  const job = (state: string, returnvalue?: unknown) => ({
    getState: async () => state,
    remove: vi.fn(),
    returnvalue
  })
  const released = () => executeRaw.mock.calls.map(([query]) => query.values[0])

  function setup(jobs: Record<string, ReturnType<typeof job> | undefined>) {
    const counts: Record<string, number> = {}
    findLogs.mockReset().mockResolvedValue(Object.keys(jobs).map((id) => ({ id })))
    const redis = {
      incr: async (key: string) => (counts[key] = (counts[key] ?? 0) + 1),
      expire: vi.fn()
    }
    const getJob = async (id: string) => jobs[id.replace('webhook-', '')]
    return createStaleWebhookRecovery({ getJob } as any, redis as any)
  }
  const wait = () => vi.advanceTimersByTime(STALE_WEBHOOK_MIN_AGE_MS)

  beforeEach(() => {
    vi.useFakeTimers()
    executeRaw.mockReset().mockResolvedValue(1)
    finishQueuedWebhook.mockReset()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('hands back rows whose job is lost or has failed, and leaves live jobs alone', async () => {
    const failed = job('failed')
    const recover = setup({
      lost: undefined,
      failed,
      waiting: job('waiting'),
      delayed: job('delayed'),
      active: job('active')
    })

    await expect(recover()).resolves.toBe(0)
    wait()
    await expect(recover()).resolves.toBe(2)

    expect(released()).toEqual(['lost', 'failed'])
    // BullMQ would ignore the new job otherwise.
    expect(failed.remove).toHaveBeenCalledTimes(1)
    expect(finishQueuedWebhook).not.toHaveBeenCalled()
  })

  it('skips a run while one is active', async () => {
    const recover = setup({ lost: undefined })
    let answer = (_rows: object[]) => {}
    findLogs.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))

    const first = recover()
    await expect(recover()).resolves.toBe(0)
    expect(findLogs).toHaveBeenCalledTimes(1)

    answer([])
    await first
    await recover()
    expect(findLogs).toHaveBeenCalledTimes(2)
  })

  it('leaves a row alone that gets its job in the meantime', async () => {
    const jobs: Parameters<typeof setup>[0] = { late: undefined }
    const recover = setup(jobs)
    await recover()
    jobs.late = job('waiting')
    wait()
    await expect(recover()).resolves.toBe(0)
    jobs.late = undefined
    await expect(recover()).resolves.toBe(0)
  })

  it('looks only at unprocessed rows of the last 24 hours', async () => {
    await setup({})()
    const { where } = findLogs.mock.calls[0]![0]
    expect(where).toMatchObject({
      status: 'QUEUED',
      processedAt: null,
      provider: { not: 'resend' }
    })
    expect(Date.now() - where.createdAt.gt.getTime()).toBe(24 * 60 * 60 * 1000)
    expect(Date.now() - where.createdAt.lt.getTime()).toBe(STALE_WEBHOOK_MIN_AGE_MS)
  })

  it('gives up on a row whose job is lost again and again', async () => {
    const recover = setup({ lost: undefined })
    for (let i = 0; i <= MAX_WEBHOOK_RECOVERIES; i++) {
      await recover()
      wait()
      await recover()
    }

    expect(released()).toHaveLength(MAX_WEBHOOK_RECOVERIES)
    expect(finishQueuedWebhook.mock.calls).toEqual([
      ['lost', 'FAILED', 'The job was lost repeatedly']
    ])
  })

  it('stores the missing result of a completed job instead of repeating it', async () => {
    const recover = setup({
      done: job('completed', { handled: true, message: 'ok' }),
      ignored: job('completed', { handled: false, message: 'User not found' })
    })
    await expect(recover()).resolves.toBe(0)
    expect(released()).toEqual([])
    expect(finishQueuedWebhook.mock.calls).toEqual([
      ['done', 'PROCESSED', 'ok'],
      ['ignored', 'IGNORED', 'User not found']
    ])
  })
})

describe('Intervals.icu events (CW-1222)', () => {
  const events = [
    { athlete_id: 'i1', type: 'ACTIVITY_UPDATED', activity: { id: 'a1' } },
    // A single calendar event has an `events` list of its own.
    { athlete_id: 'i2', type: 'CALENDAR_UPDATED', events: [{ id: 5 }] }
  ]
  const updateData = vi.fn()
  const split = (queue: any) =>
    processIntervalsBulkJob({ id: 'bulk', data: { payload: { events } }, updateData }, queue)

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    updateData.mockReset()
    updateWebhookStatus.mockReset()
    executeRaw.mockReset().mockResolvedValue(1)
    processIntervalsEvent.mockReset().mockResolvedValue({ handled: true, message: 'done' })
    logWebhookRequest
      .mockReset()
      .mockImplementation(async (log: any) => ({ id: log.payload.athlete_id ?? 'parent', ...log }))
    findIntegration
      .mockReset()
      .mockImplementation(async ({ where }: any) => ({ userId: `user-${where.externalUserId}` }))
    findIntegrations.mockReset().mockImplementation(async ({ where }: any) =>
      (where.externalUserId?.in || []).map((id: string) => ({
        externalUserId: id,
        userId: `user-${id}`
      }))
    )
  })
  afterEach(() => vi.restoreAllMocks())

  it('logs each event so that only its own job processes it', async () => {
    const add = vi.fn()
    await expect(split({ add })).resolves.toEqual({ queuedCount: 2 })
    expect(findIntegrations).toHaveBeenCalledExactlyOnceWith({
      where: { provider: 'intervals', externalUserId: { in: ['i1', 'i2'] } },
      select: { externalUserId: true, userId: true }
    })
    expect(findIntegration).not.toHaveBeenCalled()
    expect(logWebhookRequest.mock.calls.map(([log]) => log.status)).toEqual(Array(3).fill('QUEUED'))
    expect(updateData).toHaveBeenCalledWith(expect.objectContaining({ logId: 'parent' }))
    expect(add.mock.calls.map(([, , options]) => options)).toEqual([
      { jobId: 'webhook-i1', attempts: 5, backoff: { type: 'exponential', delay: 30_000 } },
      { jobId: 'webhook-i2', attempts: 5, backoff: { type: 'exponential', delay: 30_000 } }
    ])
  })

  it('processes the same events when they could not be queued at first', async () => {
    const add = vi.fn().mockRejectedValue(new Error('redis down'))
    await split({ add })
    expect(executeRaw.mock.calls.map(([query]) => query.values)).toEqual([['i1'], ['i2']])

    for (const [log] of logWebhookRequest.mock.calls.slice(1)) {
      const { queueJobName, jobData } = buildWebhookJob({ id: 'log', query: null, ...log })
      expect(queueJobName).toBe('intervals-webhook')
      await processIntervalsWebhookJob({ id: 'job', data: jobData })
    }
    expect(processIntervalsEvent.mock.calls).toEqual(
      events.map((event) => [`user-${event.athlete_id}`, event.type, event])
    )
  })

  it('goes on with the other events after a failure', async () => {
    logWebhookRequest
      .mockResolvedValueOnce({ id: 'parent' })
      .mockRejectedValueOnce(new Error('database down'))
      .mockResolvedValueOnce({ id: 'i2' })
    const add = vi.fn()
    await expect(split({ add })).rejects.toThrow('database down')
    expect(add).toHaveBeenCalledTimes(1)
    expect(updateWebhookStatus).toHaveBeenCalledWith('parent', 'FAILED', 'database down')
  })

  it('skips an athlete who is not connected and queues the other events', async () => {
    findIntegrations.mockResolvedValueOnce([{ externalUserId: 'i2', userId: 'user-i2' }])
    const add = vi.fn()
    await expect(split({ add })).resolves.toEqual({ queuedCount: 1 })
    expect(updateWebhookStatus).toHaveBeenCalledWith(
      'parent',
      'PROCESSED',
      'Dispatched 1 child events (1 orphaned, no integration)'
    )
  })

  it('passes the delivery identity and original queue time on a retry', async () => {
    await processIntervalsWebhookJob({
      id: 'job',
      data: { userId: 'u', event: events[1], type: 'CALENDAR_UPDATED', logId: 'original' },
      attemptsMade: 1,
      timestamp: 123
    })
    expect(processIntervalsEvent).toHaveBeenCalledWith('u', 'CALENDAR_UPDATED', events[1], {
      logId: 'original',
      queuedAt: 123
    })
  })

  it('ignores an event whose athlete is not connected any more', async () => {
    findIntegration.mockResolvedValue(null)
    await processIntervalsWebhookJob({ id: 'job', data: { event: events[0], logId: 'log' } })
    expect(processIntervalsEvent).not.toHaveBeenCalled()
    expect(updateWebhookStatus).toHaveBeenCalledWith('log', 'IGNORED', 'User not found')
  })
})

describe('Log row of a webhook job', () => {
  it('is created in QUEUED, away from the poller, and used again by a retry', async () => {
    logWebhookRequest.mockReset().mockResolvedValue({ id: 'log-1' })
    const job: any = { data: { provider: 'whoop' }, updateData: async (d: any) => (job.data = d) }

    expect(await ensureWebhookLog(job, { provider: 'whoop' })).toBe('log-1')
    expect(await ensureWebhookLog(job, { provider: 'whoop' })).toBe('log-1')

    expect(logWebhookRequest.mock.calls).toEqual([[{ provider: 'whoop', status: 'QUEUED' }]])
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
    recordUserRedisRun.mockClear()
    markUserRedisRunInactive.mockClear()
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

  it('tells the task when it was queued (CW-1538)', async () => {
    handler.mockResolvedValue('done')
    const timestamp = Date.UTC(2026, 11, 28, 10)

    await processMainTaskJob(Object.assign(makeJob(), { timestamp }), runNow)

    expect(handler.mock.calls[0]![1]).toMatchObject({ createdAt: new Date(timestamp) })
  })

  it('tells the task when a stalled job runs again with the same attempt number', async () => {
    handler.mockResolvedValue('done')

    await processMainTaskJob(Object.assign(makeJob(), { stalledCounter: 0 }), runNow)
    await processMainTaskJob(Object.assign(makeJob(), { stalledCounter: 1 }), runNow)

    expect(handler.mock.calls.map(([, context]) => context)).toMatchObject([
      { attemptNumber: 1, isRestart: false },
      { attemptNumber: 1, isRestart: true }
    ])
  })

  it('completes a task that ends in time and clears its timer', async () => {
    handler.mockResolvedValue('done')

    await expect(processMainTaskJob(makeJob(), runNow)).resolves.toBe('done')

    expect(publishedStatuses()).toEqual(['EXECUTING', 'COMPLETED'])
    expect(recordUserRedisRun).toHaveBeenCalledWith(
      'user-1',
      'job-1',
      'test-deadline',
      expect.any(Number)
    )
    expect(markUserRedisRunInactive).toHaveBeenCalledWith('user-1', 'job-1', 'test-deadline')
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

describe('Webhook poll scheduler and burst draining (Finding 3)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('drains full batches back-to-back in one poll without waiting for the next interval', async () => {
    const fullBatch = Array.from({ length: WEBHOOK_POLL_BATCH_SIZE }, (_, i) => ({
      id: `log-${i}`,
      provider: 'garmin',
      eventType: 'PUSH',
      payload: {},
      headers: null,
      query: null,
      secretStatus: null
    }))
    const tailBatch = [
      {
        id: 'log-last',
        provider: 'garmin',
        eventType: 'PUSH',
        payload: {},
        headers: null,
        query: null,
        secretStatus: null
      }
    ]
    const claim = vi.fn().mockResolvedValueOnce(fullBatch).mockResolvedValueOnce(tailBatch)
    const add = vi.fn().mockResolvedValue({})
    const poller = createWebhookPoller({ $queryRaw: claim, $executeRaw: vi.fn() }, { add }, vi.fn())

    await poller()

    expect(claim).toHaveBeenCalledTimes(2)
    expect(add).toHaveBeenCalledTimes(WEBHOOK_POLL_BATCH_SIZE + 1)
  })

  it('uses 30 s fallback when Redis signals are ready, 5 s when down, and wakes immediately on signal', async () => {
    vi.useFakeTimers()
    let signalListener: (() => void) | null = null
    let statusListener: ((connected: boolean) => void) | null = null
    let connected = true
    const poll = vi.fn().mockResolvedValue(undefined)

    const scheduler = createWebhookPollScheduler({
      poll,
      isSignalChannelReady: () => connected,
      onSignal: (fn) => {
        signalListener = fn
        return () => {
          signalListener = null
        }
      },
      onStatusChange: (fn) => {
        statusListener = fn
        return () => {
          statusListener = null
        }
      }
    })

    expect(scheduler.getCurrentIntervalMs()).toBe(WEBHOOK_POLL_FALLBACK_INTERVAL_MS)

    // No idle poll at 5s while Redis pub/sub is connected.
    await vi.advanceTimersByTimeAsync(5_000)
    expect(poll).not.toHaveBeenCalled()

    // Incoming signal wakes poller immediately.
    signalListener!()
    await vi.advanceTimersByTimeAsync(0)
    expect(poll).toHaveBeenCalledTimes(1)

    // Fallback runs at 30s.
    await vi.advanceTimersByTimeAsync(25_000)
    expect(poll).toHaveBeenCalledTimes(2)

    // Redis disconnect falls back to 5s immediately so pickup stays <= 5s.
    connected = false
    statusListener!(false)
    expect(scheduler.getCurrentIntervalMs()).toBe(WEBHOOK_POLL_DISCONNECTED_INTERVAL_MS)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(poll).toHaveBeenCalledTimes(3)

    // A signal arriving while a poll is in flight triggers one follow-up pass.
    let resolveInFlight: () => void = () => {}
    poll.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveInFlight = resolve
        })
    )
    signalListener!()
    signalListener!()
    expect(poll).toHaveBeenCalledTimes(4)
    resolveInFlight()
    await vi.advanceTimersByTimeAsync(0)
    expect(poll).toHaveBeenCalledTimes(5)

    scheduler.stop()
  })

  it('retries failed polls after 5 s instead of 30 s and ignores wake-ups during the 5 s failure cooldown', async () => {
    vi.useFakeTimers()
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    let signalListener: (() => void) | null = null
    const claim = vi.fn().mockRejectedValue(new Error('db unavailable'))
    const poller = createWebhookPoller(
      { $queryRaw: claim, $executeRaw: vi.fn() },
      { add: vi.fn() },
      vi.fn()
    )

    const scheduler = createWebhookPollScheduler({
      poll: poller,
      isSignalChannelReady: () => true,
      onSignal: (fn) => {
        signalListener = fn
        return () => {
          signalListener = null
        }
      },
      onStatusChange: () => () => {}
    })

    // First failure triggered by wake-up.
    signalListener!()
    await vi.advanceTimersByTimeAsync(0)
    expect(claim).toHaveBeenCalledTimes(1)

    // Burst of wake-ups within 5 s must not fire early or advance the failure streak.
    signalListener!()
    signalListener!()
    await vi.advanceTimersByTimeAsync(4_999)
    expect(claim).toHaveBeenCalledTimes(1)

    // Retries at 5 s (not 30 s).
    await vi.advanceTimersByTimeAsync(1)
    expect(claim).toHaveBeenCalledTimes(2)

    // Third failure arrives 5 s later -> escalates on the original 5 s cadence.
    await vi.advanceTimersByTimeAsync(5_000)
    expect(claim).toHaveBeenCalledTimes(3)
    expect(
      errorSpy.mock.calls.some(([msg]) => String(msg).includes('WEBHOOK INGESTION HALTED'))
    ).toBe(true)

    // Once healthy, returns to the 30 s fallback interval.
    claim.mockResolvedValue([])
    await vi.advanceTimersByTimeAsync(5_000)
    expect(claim).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(claim).toHaveBeenCalledTimes(4)

    scheduler.stop()
    errorSpy.mockRestore()
  })
})

describe('Scheduled job timestamp resolution', () => {
  const handler = vi.fn()
  registerTaskHandler('test-scheduled-timestamp', handler)

  const runNow = (_key: string | undefined, _limit: number, work: () => Promise<any>) => work()

  beforeEach(() => {
    handler.mockReset().mockResolvedValue({ ok: true })
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('passes BullMQ scheduled execution time (prevMillis) instead of job creation time', async () => {
    const createdAt = Date.parse('2026-04-01T08:05:00.000Z')
    const scheduledFor = Date.parse('2026-04-01T09:05:00.000Z')
    const job = {
      id: 'sched-1',
      name: 'test-scheduled-timestamp',
      timestamp: createdAt,
      delay: 3_600_000,
      processedOn: scheduledFor + 120,
      attemptsMade: 0,
      opts: { attempts: 3, delay: 3_600_000, prevMillis: scheduledFor },
      data: {
        schedule: { scheduleId: 'task-schedule:poll-ultrahuman', timezone: 'UTC' },
        options: { tags: ['system:schedule'] }
      }
    } as unknown as Job

    await processMainTaskJob(job, runNow)

    expect(handler).toHaveBeenCalledTimes(1)
    const receivedPayload = handler.mock.calls[0]![0]
    expect(receivedPayload.timestamp).toEqual(new Date('2026-04-01T09:05:00.000Z'))
  })

  it('falls back to timestamp + delay or processedOn when prevMillis is absent', () => {
    const createdAt = Date.parse('2026-04-01T08:05:00.000Z')
    const scheduledFor = Date.parse('2026-04-01T09:05:00.000Z')

    expect(
      resolveScheduledJobTimestamp({
        timestamp: createdAt,
        delay: 3_600_000,
        processedOn: undefined,
        opts: {}
      })
    ).toEqual(new Date(scheduledFor))

    expect(
      resolveScheduledJobTimestamp({
        timestamp: createdAt,
        delay: 0,
        processedOn: scheduledFor + 50,
        opts: {}
      })
    ).toEqual(new Date(scheduledFor + 50))
  })
})

it.each([
  ['generate-report', 'report', 'reportId', 'status'],
  ['generate-custom-report', 'report', 'reportId', 'status'],
  ['analyze-workout', 'workout', 'workoutId', 'aiAnalysisStatus'],
  ['analyze-wellness', 'wellness', 'wellnessId', 'aiAnalysisStatus']
] as const)(
  'ends a terminally stalled %s without overwriting a completed result',
  async (name, model, key, field) => {
    const { prisma } = await import('../../../server/utils/db')
    const job = {
      name,
      id: 'stalled',
      data: { payload: { [key]: 'row' }, options: { tags: ['user:a'] } }
    } as Job
    await handleMainTaskFailure(job, new Error('job stalled more than allowable limit'))
    expect(prisma[model].updateMany).toHaveBeenCalledWith({
      where: {
        id: 'row',
        userId: 'a',
        [field]: {
          in: model === 'report' ? ['PENDING', 'QUEUED', 'PROCESSING'] : ['PENDING', 'PROCESSING']
        }
      },
      data: { [field]: 'FAILED' }
    })
  }
)

describe('a job without another attempt', () => {
  const makeJob = (payload: object, attemptsMade = 3) =>
    ({
      name: 'generate-report',
      id: 'job',
      attemptsMade,
      opts: { attempts: 3 },
      data: { payload, options: { tags: ['user:a'] } }
    }) as unknown as Job
  const error = new Error('Database is down')

  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it.each([
    ['report', 'reportId', ['PENDING', 'QUEUED', 'PROCESSING']],
    ['activityRecommendation', 'recommendationId', 'PROCESSING']
  ] as const)('ends an unfinished %s and gives its allowance back', async (model, key, status) => {
    const { prisma } = await import('../../../server/utils/db')
    const usage = await import('../../../server/utils/quotas/run-usage')

    await handleMainTaskFailure(makeJob({ [key]: 'row' }), error)

    expect(prisma[model].updateMany).toHaveBeenCalledExactlyOnceWith({
      where: {
        id: 'row',
        userId: 'a',
        status: typeof status === 'string' ? status : { in: status }
      },
      data: expect.objectContaining({ status: 'FAILED' })
    })
    expect(
      model === 'report' ? usage.releaseReportUsage : usage.releaseRecommendationUsage
    ).toHaveBeenCalledExactlyOnceWith('row', { rethrow: true })
  })

  it('tries the release again for a report that is already marked as failed', async () => {
    vi.useFakeTimers()
    const { prisma } = await import('../../../server/utils/db')
    const { releaseReportUsage } = await import('../../../server/utils/quotas/run-usage')
    vi.mocked(releaseReportUsage).mockRejectedValueOnce(error)
    // The second time the report is not unfinished any more.
    vi.mocked(prisma.report.updateMany)
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 })
    vi.mocked(prisma.report.count).mockResolvedValueOnce(1)

    const done = handleMainTaskFailure(makeJob({ reportId: 'row' }), error)
    await vi.runAllTimersAsync()
    await done

    expect(releaseReportUsage).toHaveBeenCalledTimes(2)
  })

  it('is told from one that is tried again, and from one that gives up early', async () => {
    const { prisma } = await import('../../../server/utils/db')
    await handleMainTaskFailure(makeJob({ reportId: 'row' }, 1), error)
    expect(prisma.report.updateMany).not.toHaveBeenCalled()

    await handleMainTaskFailure(makeJob({ reportId: 'row' }, 1), new UnrecoverableError('gone'))
    expect(prisma.report.updateMany).toHaveBeenCalledOnce()
  })

  it('leaves no failed weekly report that nobody asked for', async () => {
    const { prisma } = await import('../../../server/utils/db')
    const job = makeJob({ reportId: 'row', automatic: true })
    await handleMainTaskFailure(
      Object.assign(job, { name: 'generate-weekly-report' }) as unknown as Job,
      error
    )
    expect(prisma.report.updateMany).not.toHaveBeenCalled()
    expect(prisma.report.deleteMany).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'row', userId: 'a', status: { in: ['PENDING', 'QUEUED', 'PROCESSING'] } }
    })
  })

  it('waits for the database to come back', async () => {
    vi.useFakeTimers()
    const { prisma } = await import('../../../server/utils/db')
    vi.mocked(prisma.report.updateMany).mockRejectedValueOnce(error)

    const done = handleMainTaskFailure(makeJob({ reportId: 'row' }), error)
    await vi.runAllTimersAsync()
    await done

    expect(prisma.report.updateMany).toHaveBeenCalledTimes(2)
  })

  it('leaves a finished report and its allowance alone', async () => {
    const { prisma } = await import('../../../server/utils/db')
    const { releaseReportUsage } = await import('../../../server/utils/quotas/run-usage')
    vi.mocked(prisma.report.updateMany).mockResolvedValueOnce({ count: 0 })
    await handleMainTaskFailure(makeJob({ reportId: 'row' }), error)
    expect(releaseReportUsage).not.toHaveBeenCalled()
  })
})
