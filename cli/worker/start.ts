import type { Job, JobsOptions, Queue } from 'bullmq'
import { DelayedError, UnrecoverableError, Worker } from 'bullmq'
import IORedis from 'ioredis'
import chalk from 'chalk'
import http from 'http'
import v8 from 'node:v8'
import { randomUUID } from 'node:crypto'
import { WORKER_MAX_OLD_SPACE_SIZE_MB } from './ensure-heap'
import { acquireExclusiveLock } from '../../server/utils/exclusive-lock'
import { IntervalsService } from '../../server/utils/services/intervalsService'
import { GarminService, type GarminAdminEvents } from '../../server/utils/services/garminService'
import { WhoopService } from '../../server/utils/services/whoopService'
import { OuraService } from '../../server/utils/services/ouraService'
import { processStravaWebhookEvent } from '../../server/utils/services/stravaService'
import { ResendService } from '../../server/utils/services/resendService'
import {
  finishQueuedWebhook,
  logWebhookRequest,
  updateWebhookStatus,
  WEBHOOK_PENDING_SIGNAL
} from '../../server/utils/webhook-logger'
import {
  isRealtimeSubscribed,
  onRealtimeSignal,
  onRealtimeSubscriptionStatus,
  startRealtimeSubscription,
  stopRealtimeSubscription
} from '../../server/utils/realtime-bus'
import { Prisma } from '@prisma/client'
import { prisma } from '../../server/utils/db'
import { recoverInterruptedTelegramReplies } from '../../server/utils/telegram-recovery'
import { webhookQueue, pingQueue, streamsQueue, mainTaskQueue } from '../../server/utils/queue'
import { executeRegisteredTask, getRegisteredTaskIds } from '../../server/utils/task-registry'
import {
  ensureTaskHandlersRegistered,
  getLoadedTaskDefinitions,
  type LoadedTaskDefinition
} from './task-handler-loader'
import { getRedisRetryDelay, isRedisConnectionError } from '../../server/utils/redis-connection'
import { formatErrorMessage } from '../../server/utils/log-format'
import {
  isIntegrationAuthError,
  shouldReportIntegrationErrorToSentry
} from '../../server/utils/integration-errors'
import {
  dispatchTask,
  withTaskSlot,
  formatTaskRunId,
  getRedisBackoff,
  getTaskDriver,
  markUserRedisRunInactive,
  recordUserRedisRun,
  redisBackoffStrategy,
  touchUserRunIndex
} from '../../server/utils/task-dispatcher'
import { activityRecommendationRepository } from '../../server/utils/repositories/activityRecommendationRepository'
import { releaseRecommendationUsage, releaseReportUsage } from '../../server/utils/quotas/run-usage'
import { publishTaskRunUpdateEvent } from '../../server/utils/task-run-events'
import { isAbortTaskError, runWithDeadline } from '../../server/utils/task-retry'
import { getGeminiErrorTags } from '../../server/utils/gemini-error-tag'
import { startWorkerHeartbeat } from '../../server/utils/worker-heartbeat'
import { Command } from 'commander'
import * as Sentry from '@sentry/node'
import { SENTRY_DATA_COLLECTION } from '../../shared/sentry-data-collection'

const verboseWorkerLogs = process.env.CW_VERBOSE_WORKER_LOGS === '1'

/** The task ids in `CW_DISABLED_SCHEDULES`, a comma-separated list. */
function getDisabledSchedules(scheduledTasks: LoadedTaskDefinition[]) {
  const ids = (process.env.CW_DISABLED_SCHEDULES || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
  for (const id of ids) {
    if (scheduledTasks.some((task) => task.id === id)) {
      console.warn(chalk.yellow(`Schedule ${id} is off (CW_DISABLED_SCHEDULES)`))
    } else {
      console.warn(chalk.yellow(`CW_DISABLED_SCHEDULES names an unknown schedule: ${id}`))
    }
  }
  return new Set(ids)
}

export async function registerScheduledTasks(
  queue: {
    getJobSchedulers: (
      start?: number,
      end?: number,
      asc?: boolean
    ) => Promise<Array<{ key: string }>>
    removeJobScheduler: (key: string) => Promise<unknown>
    upsertJobScheduler: (
      id: string,
      scheduler: { pattern: string; tz?: string },
      jobTemplate: {
        name: string
        data?: any
        opts?: any
      }
    ) => Promise<unknown>
  },
  taskDefinitions: LoadedTaskDefinition[]
): Promise<number> {
  const allScheduledTasks = taskDefinitions.filter((task) => task.schedule?.cron)
  const disabled = getDisabledSchedules(allScheduledTasks)
  const scheduledTasks = allScheduledTasks.filter((task) => !disabled.has(task.id))
  const desiredSchedulerIds = new Set(
    scheduledTasks.map((definition) => `task-schedule:${definition.id}`)
  )
  const existingSchedulers = await queue.getJobSchedulers(0, -1, true)
  await Promise.all(
    existingSchedulers
      .filter(
        (scheduler) =>
          scheduler.key.startsWith('task-schedule:') && !desiredSchedulerIds.has(scheduler.key)
      )
      .map((scheduler) => queue.removeJobScheduler(scheduler.key))
  )
  await Promise.all(
    scheduledTasks.map((definition) =>
      queue.upsertJobScheduler(
        `task-schedule:${definition.id}`,
        {
          pattern: definition.schedule!.cron,
          tz: definition.schedule?.timezone || 'UTC'
        },
        {
          name: definition.id,
          data: {
            schedule: {
              scheduleId: `task-schedule:${definition.id}`,
              timezone: definition.schedule?.timezone || 'UTC'
            },
            options: {
              queueName: definition.queue?.name,
              concurrencyLimit: definition.queue?.concurrencyLimit,
              maxDuration: definition.maxDuration,
              tags: ['system:schedule']
            }
          },
          opts: {
            attempts: definition.retry?.maxAttempts || 3,
            backoff: getRedisBackoff(definition)
          }
        }
      )
    )
  )
  return scheduledTasks.length
}

export const WEBHOOK_POLL_BATCH_SIZE = 50

export type ClaimedWebhookLog = {
  id: string
  provider: string
  eventType: string | null
  payload: unknown
  headers: unknown
  query: unknown
  secretStatus: string | null
}

type WebhookClaimClient = {
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>
  $executeRaw(query: Prisma.Sql): Promise<number>
}

/**
 * Atomically claim a batch of PENDING webhook logs.
 *
 * Selection and the transition to QUEUED happen in a single statement, so two
 * worker instances polling at the same time can never claim the same row:
 * `FOR UPDATE SKIP LOCKED` makes the loser of the race skip the locked rows
 * instead of waiting for them and re-reading a stale `PENDING` status.
 */
export async function claimPendingWebhookLogs(
  client: WebhookClaimClient,
  limit: number = WEBHOOK_POLL_BATCH_SIZE
): Promise<ClaimedWebhookLog[]> {
  const rows = await client.$queryRaw<ClaimedWebhookLog[]>(Prisma.sql`
    UPDATE "WebhookLog"
    SET "status" = 'QUEUED'
    WHERE "id" IN (
      SELECT "id"
      FROM "WebhookLog"
      WHERE "status" = 'PENDING'
      ORDER BY "createdAt" ASC
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING "id", "provider", "eventType", "payload", "headers", "query", "secretStatus"
  `)
  return rows ?? []
}

/**
 * Number of consecutive claim-query failures before the poller escalates.
 *
 * The poller runs every 5s, so this is ~15s of a fully halted webhook pipeline
 * before we alert — long enough to ride out a single connection blip, short
 * enough that a genuinely broken claim query is not silent.
 */
export const WEBHOOK_CLAIM_ESCALATION_THRESHOLD = 3

/** A streak that goes on escalates again after this many more failures, about every 8 minutes. */
export const WEBHOOK_ESCALATION_REPEAT = 100

/**
 * Tracks consecutive failures of one step of the poller: the claim query or the enqueue.
 *
 * A claim that fails permanently (a malformed statement, a dropped column, a
 * bind parameter Postgres will not accept) halts all webhook processing while
 * producing nothing louder than a `console.error` every 5 seconds — the poller's
 * only escalation path is `isRedisConnectionError`, which such a failure is not.
 * This distinguishes a transient blip from a lasting failure, and escalates when
 * a streak reaches the threshold and after every `WEBHOOK_ESCALATION_REPEAT` failures from there.
 */
export function createWebhookFailureTracker(options: {
  threshold?: number
  onEscalate: (error: unknown, consecutiveFailures: number) => void
}) {
  const threshold = options.threshold ?? WEBHOOK_CLAIM_ESCALATION_THRESHOLD
  let consecutiveFailures = 0
  let escalated = false

  return {
    /** A successful claim ends the streak and re-arms escalation. */
    recordSuccess(): void {
      consecutiveFailures = 0
      escalated = false
    },
    /** Returns the current streak length. Escalates at the threshold and at each repeat. */
    recordFailure(error: unknown): number {
      consecutiveFailures++
      const beyond = consecutiveFailures - threshold
      if (beyond >= 0 && beyond % WEBHOOK_ESCALATION_REPEAT === 0) {
        escalated = true
        options.onEscalate(error, consecutiveFailures)
      }
      return consecutiveFailures
    },
    get consecutiveFailures(): number {
      return consecutiveFailures
    },
    get hasEscalated(): boolean {
      return escalated
    }
  }
}

/**
 * Hand a claimed webhook log back to the poller when the BullMQ enqueue failed,
 * so the webhook is retried instead of being stranded in QUEUED with no job.
 * Guarded on `status = 'QUEUED'` so it can never resurrect a row that another
 * code path has already moved to a terminal status.
 */
export async function releaseClaimedWebhookLog(
  client: WebhookClaimClient,
  id: string
): Promise<void> {
  await client.$executeRaw(Prisma.sql`
    UPDATE "WebhookLog"
    SET "status" = 'PENDING'
    WHERE "id" = ${id} AND "status" = 'QUEUED'
  `)
}

/** One queue job per webhook log, so a log that is queued twice is still processed once. */
export const webhookJobId = (logId: string) => `webhook-${logId}`

/** Skips a call while an earlier one is still running, so slow runs of a timer do not overlap. */
function skipWhileRunning<T>(run: () => Promise<T>, skipped: T): () => Promise<T> {
  let running = false
  return async () => {
    if (running) return skipped
    running = true
    try {
      return await run()
    } finally {
      running = false
    }
  }
}

type RecoveryCounter = Pick<IORedis, 'incr' | 'expire'>

/** How long a row has to be without a job before it is queued again. */
export const STALE_WEBHOOK_MIN_AGE_MS = 5 * 60 * 1000
/** Older rows are never queued again. */
const STALE_WEBHOOK_MAX_AGE_MS = 24 * 60 * 60 * 1000
/** A delivery that stops the worker each time must not come back for ever. */
export const MAX_WEBHOOK_RECOVERIES = 2

async function countWebhookRecovery(redis: RecoveryCounter, logId: string): Promise<number> {
  const key = `webhook-recovery:${logId}`
  const count = await redis.incr(key)
  await redis.expire(key, (2 * STALE_WEBHOOK_MAX_AGE_MS) / 1000)
  return count
}

/**
 * Hands rows that stay in QUEUED without a job back to the poller. They are left behind when a
 * worker stops between the claim and the enqueue, when Redis loses the job, or when a job failed
 * because its worker stopped. Returns the number of rows handed back by each run; a run that starts
 * while another is active does nothing.
 */
export function createStaleWebhookRecovery(queue: Pick<Queue, 'getJob'>, redis: RecoveryCounter) {
  // A row does not say since when it is queued, so the time counts from the first look.
  let firstSeen = new Map<string, number>()

  return skipWhileRunning(async () => {
    const now = Date.now()
    const rows = await prisma.webhookLog.findMany({
      where: {
        status: 'QUEUED',
        processedAt: null,
        // Resend events are processed by a task instead of a webhook job.
        provider: { not: 'resend' },
        createdAt: {
          gt: new Date(now - STALE_WEBHOOK_MAX_AGE_MS),
          lt: new Date(now - STALE_WEBHOOK_MIN_AGE_MS)
        }
      },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
      take: 500
    })

    const waiting = new Map<string, number>()
    let recovered = 0
    const STALE_RECOVERY_BATCH_SIZE = 25
    for (let i = 0; i < rows.length; i += STALE_RECOVERY_BATCH_SIZE) {
      const chunk = rows.slice(i, i + STALE_RECOVERY_BATCH_SIZE)
      const inspections = await Promise.all(
        chunk.map(async ({ id }) => {
          const job = await queue.getJob(webhookJobId(id))
          const state = await job?.getState()
          return { id, job, state }
        })
      )
      for (const { id, job, state } of inspections) {
        if (job && state === 'completed') {
          // Only the result is missing in the row.
          const { handled, message } = job.returnvalue ?? {}
          await finishQueuedWebhook(id, handled === false ? 'IGNORED' : 'PROCESSED', message)
          continue
        }
        if (job && state !== 'failed') continue

        const since = firstSeen.get(id) ?? now
        if (now - since < STALE_WEBHOOK_MIN_AGE_MS) {
          waiting.set(id, since)
          continue
        }

        if ((await countWebhookRecovery(redis, id)) > MAX_WEBHOOK_RECOVERIES) {
          await finishQueuedWebhook(id, 'FAILED', 'The job was lost repeatedly')
          continue
        }
        // BullMQ ignores a new job while a failed one with the same ID exists.
        await job?.remove()
        await releaseClaimedWebhookLog(prisma, id)
        recovered++
      }
    }
    firstSeen = waiting
    return recovered
  }, 0)
}

/**
 * Map a claimed webhook log onto the BullMQ job name + payload the webhook
 * worker expects.
 */
export function buildWebhookJob(log: ClaimedWebhookLog): {
  queueJobName: string
  jobData: Record<string, unknown>
} {
  let queueJobName = `${log.provider}-webhook`
  let provider = log.provider
  let jobData: Record<string, unknown> = {
    provider,
    type: log.eventType,
    payload: log.payload,
    headers: log.headers,
    query: log.query,
    logId: log.id,
    // Oauth specific fields
    appName: log.eventType?.startsWith('oauth:') ? log.eventType.split(':')[1] : 'unknown',
    secretMatched: log.secretStatus === 'SECRET_MATCHED'
  }

  // Deliveries and the single events they are split into are both logged as 'intervals'. Only a
  // single event names its athlete at the top level.
  const intervalsEvent = log.payload as { athlete_id?: unknown } | null
  if (provider === 'intervals' && intervalsEvent?.athlete_id) {
    queueJobName = 'intervals-webhook'
    jobData = { provider, type: log.eventType, event: intervalsEvent, logId: log.id }
  } else if (provider === 'intervals-bulk' || provider === 'intervals') {
    queueJobName = 'intervals-webhook-bulk'
    provider = 'intervals-bulk' // Force bulk handler for both kinds of delivery
    jobData.provider = provider
  } else if (provider === 'oauth-generic') {
    queueJobName = 'oauth-webhook'
  } else if (provider === 'resend') {
    const payload = (log.payload || {}) as Record<string, any>
    jobData = {
      provider: 'resend',
      type: payload.type || log.eventType,
      data: payload.data,
      createdAt: payload.created_at,
      logId: log.id
    }
  }

  return { queueJobName, jobData }
}

/**
 * Strava events are confirmed through its API before they are applied. When Strava gives
 * no answer the job fails, so it is retried after 5, 10, 20 and 40 minutes.
 */
export const STRAVA_WEBHOOK_JOB_OPTIONS: JobsOptions = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 5 * 60 * 1000 }
}

/** Retry transient failures quickly while download tokens are still valid. */
const SHORT_WEBHOOK_RETRY_OPTIONS: JobsOptions = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 30_000 }
}

const WEBHOOK_RETRY_OPTIONS: Record<string, JobsOptions | undefined> = {
  strava: STRAVA_WEBHOOK_JOB_OPTIONS,
  garmin: SHORT_WEBHOOK_RETRY_OPTIONS,
  intervals: SHORT_WEBHOOK_RETRY_OPTIONS
}

/**
 * Garmin admin events that Garmin could not confirm are checked again after 5, 10, 20 and
 * 40 minutes.
 */
export const GARMIN_ADMIN_RETRY_JOB_OPTIONS: JobsOptions = {
  delay: 5 * 60 * 1000,
  attempts: 4,
  backoff: { type: 'exponential', delay: 10 * 60 * 1000 }
}

/**
 * Queue the retry of unconfirmed Garmin admin events. It gets the events only, so the summaries
 * of the same push are not imported again.
 */
export async function queueGarminAdminRetry(
  queue: Pick<Queue, 'add'>,
  events: GarminAdminEvents,
  logId?: string
): Promise<void> {
  try {
    await queue.add(
      'garmin-webhook',
      { provider: 'garmin', payload: events, logId, adminRetry: true },
      GARMIN_ADMIN_RETRY_JOB_OPTIONS
    )
  } catch (error) {
    console.error(chalk.red('[GarminJob] Failed to queue the admin event retry:'), error)
  }
}

/** The Redis connection of the queue waits for ever, so an enqueue without an answer ends here. */
export const WEBHOOK_ENQUEUE_TIMEOUT_MS = 10_000

async function waitForEnqueue(enqueue: Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('Redis did not accept the job in time')),
      WEBHOOK_ENQUEUE_TIMEOUT_MS
    )
  })
  try {
    await Promise.race([enqueue, timeout])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Enqueue an already-claimed batch of webhook logs.
 *
 * The claim flips the whole batch to QUEUED up front, so this function owns the
 * invariant that every row it was handed either ends up with a job or goes back
 * to PENDING. If an enqueue throws we abandon the batch (the caller treats it as
 * a poll-level failure and may restart the worker), which means every row we
 * have not enqueued yet must be released first — the claim query selects only
 * PENDING, and `createStaleWebhookRecovery` waits before it takes back a QUEUED row.
 *
 * An enqueue that timed out can still reach Redis later. The next one has the same job ID, so
 * BullMQ ignores whichever comes second.
 */
export async function drainClaimedWebhookLogs(
  client: WebhookClaimClient,
  queue: Pick<Queue, 'add'>,
  claimedLogs: ClaimedWebhookLog[]
): Promise<void> {
  for (let i = 0; i < claimedLogs.length; i++) {
    const log = claimedLogs[i]!
    const { queueJobName, jobData } = buildWebhookJob(log)

    try {
      await waitForEnqueue(
        queue.add(queueJobName, jobData, {
          ...WEBHOOK_RETRY_OPTIONS[String(jobData.provider)],
          jobId: webhookJobId(log.id)
        })
      )
    } catch (addErr) {
      for (const stranded of claimedLogs.slice(i)) {
        try {
          await releaseClaimedWebhookLog(client, stranded.id)
        } catch (releaseErr) {
          console.error(
            chalk.red(`[Poller] Failed to release webhook log ${stranded.id} back to PENDING:`),
            releaseErr
          )
        }
      }
      throw addErr
    }
  }
}

/** Reports a step of the poller that keeps failing, so that no webhook is queued. */
export function escalateWebhookFailure(
  failure: 'claim-query' | 'drain-enqueue',
  error: unknown,
  consecutiveFailures: number
) {
  const text =
    failure === 'claim-query'
      ? 'the claim query has failed'
      : 'adding claimed webhooks to the queue has failed'
  const causes =
    failure === 'claim-query'
      ? 'The database may be unavailable or failing over, or the statement may be broken.'
      : 'Redis may be unavailable, full or failing over, or it may refuse the job.'
  console.error(
    chalk.red.bold(
      `[Poller] WEBHOOK INGESTION HALTED — ${text} ${consecutiveFailures} consecutive times. ` +
        `${causes} Last error: ${formatErrorMessage(error)}`
    )
  )
  if (process.env.SENTRY_DSN) {
    Sentry.captureException(error, {
      level: 'fatal',
      tags: { worker: 'webhookPoller', failure },
      extra: { consecutiveFailures, batchSize: WEBHOOK_POLL_BATCH_SIZE }
    })
  }
}

export const WEBHOOK_POLL_FALLBACK_INTERVAL_MS = 30_000
export const WEBHOOK_POLL_DISCONNECTED_INTERVAL_MS = 5_000
export const WEBHOOK_POLL_FAILURE_RETRY_INTERVAL_MS = 5_000
const MAX_DRAIN_BATCHES_PER_POLL = 20

/**
 * One run claims PENDING webhook logs and moves them to BullMQ, draining full batches in a
 * bounded loop so bursts do not wait for the next fallback tick. A run that starts while
 * another is active does nothing.
 * Returns `false` when claim or drain failed so the scheduler can retry in 5 s.
 */
export function createWebhookPoller(
  client: WebhookClaimClient,
  queue: Pick<Queue, 'add'>,
  requestRestart: (reason: string, error: unknown) => void
) {
  // Separate streaks: a claim that works must not hide an enqueue that keeps failing.
  const claimFailures = createWebhookFailureTracker({
    onEscalate: (error, count) => escalateWebhookFailure('claim-query', error, count)
  })
  const drainFailures = createWebhookFailureTracker({
    onEscalate: (error, count) => escalateWebhookFailure('drain-enqueue', error, count)
  })
  const restartOnRedisError = (error: unknown) => {
    if (isRedisConnectionError(error)) {
      requestRestart('sql-to-queue poller lost redis connectivity', error)
    }
  }

  return skipWhileRunning(async (): Promise<boolean> => {
    for (let batch = 0; batch < MAX_DRAIN_BATCHES_PER_POLL; batch++) {
      // Claim the batch atomically: the rows come back already flipped to
      // QUEUED, so a second worker polling concurrently cannot pick them up.
      let claimedLogs: ClaimedWebhookLog[]
      try {
        claimedLogs = await claimPendingWebhookLogs(client, WEBHOOK_POLL_BATCH_SIZE)
        claimFailures.recordSuccess()
      } catch (err) {
        const streak = claimFailures.recordFailure(err)
        console.error(
          chalk.red(`[Poller] Claim query failed (consecutive failures: ${streak}):`),
          err
        )
        restartOnRedisError(err)
        return false
      }

      // An empty batch says nothing about the queue, so it does not end a streak.
      if (claimedLogs.length === 0) return true

      if (verboseWorkerLogs) {
        console.log(chalk.gray(`[Poller] Claimed ${claimedLogs.length} pending webhooks in SQL`))
      }

      try {
        await drainClaimedWebhookLogs(client, queue, claimedLogs)
        drainFailures.recordSuccess()
      } catch (err) {
        // The rows without a job are back in PENDING, so the next run tries them again.
        const streak = drainFailures.recordFailure(err)
        console.error(
          chalk.red(`[Poller] Error draining claimed webhooks (consecutive failures: ${streak}):`),
          err
        )
        restartOnRedisError(err)
        return false
      }

      if (claimedLogs.length < WEBHOOK_POLL_BATCH_SIZE) return true
    }
    return true
  }, undefined)
}

/**
 * Schedules the webhook poller with immediate Redis wake-ups and an adaptive fallback timer:
 * 30 s while the Redis signal channel is connected, 5 s when it is disconnected or disabled
 * so webhook pickup latency never degrades beyond today's 5 s window.
 * After a failed claim or drain, retries after 5 s and suppresses early wake-ups during that
 * 5 s window so alerts and restarts keep the same timing as a 5 s fixed poll.
 */
export function createWebhookPollScheduler(options: {
  poll: () => Promise<boolean | undefined>
  isSignalChannelReady: () => boolean
  onSignal: (listener: () => void) => () => void
  onStatusChange: (listener: (connected: boolean) => void) => () => void
  connectedIntervalMs?: number
  disconnectedIntervalMs?: number
  failureRetryIntervalMs?: number
}) {
  const connectedIntervalMs = options.connectedIntervalMs ?? WEBHOOK_POLL_FALLBACK_INTERVAL_MS
  const disconnectedIntervalMs =
    options.disconnectedIntervalMs ?? WEBHOOK_POLL_DISCONNECTED_INTERVAL_MS
  const failureRetryIntervalMs =
    options.failureRetryIntervalMs ?? WEBHOOK_POLL_FAILURE_RETRY_INTERVAL_MS
  let timer: ReturnType<typeof setInterval> | null = null
  let failureRetryTimer: ReturnType<typeof setTimeout> | null = null
  let failureCooldownUntil = 0
  let currentIntervalMs = 0
  let stopped = false
  let inFlight = false
  let pendingWake = false

  const clearFailureRetryTimer = () => {
    if (failureRetryTimer) {
      clearTimeout(failureRetryTimer)
      failureRetryTimer = null
    }
  }

  const scheduleFailureRetry = () => {
    if (stopped) return
    failureCooldownUntil = Date.now() + failureRetryIntervalMs
    clearFailureRetryTimer()
    failureRetryTimer = setTimeout(() => {
      failureRetryTimer = null
      void runPoll(true)
    }, failureRetryIntervalMs)
  }

  const runPoll = async (isFailureRetry = false) => {
    if (stopped) return
    if (!isFailureRetry && Date.now() < failureCooldownUntil) return
    if (inFlight) {
      pendingWake = true
      return
    }
    inFlight = true
    try {
      do {
        pendingWake = false
        const result = await options.poll()
        if (result === false) {
          pendingWake = false
          scheduleFailureRetry()
          return
        }
        failureCooldownUntil = 0
        clearFailureRetryTimer()
      } while (pendingWake && !stopped)
    } finally {
      inFlight = false
    }
  }

  const updateInterval = (connected: boolean) => {
    if (stopped) return
    const nextIntervalMs = connected ? connectedIntervalMs : disconnectedIntervalMs
    if (timer && currentIntervalMs === nextIntervalMs) return
    if (timer) clearInterval(timer)
    currentIntervalMs = nextIntervalMs
    timer = setInterval(() => {
      void runPoll()
    }, nextIntervalMs)
  }

  updateInterval(options.isSignalChannelReady())
  const offSignal = options.onSignal(() => {
    void runPoll()
  })
  const offStatus = options.onStatusChange((connected) => {
    updateInterval(connected)
    if (connected) {
      // Catch anything inserted while the signal channel was reconnecting.
      void runPoll()
    }
  })

  return {
    wake: () => void runPoll(),
    getCurrentIntervalMs: () => currentIntervalMs,
    stop: () => {
      stopped = true
      if (timer) clearInterval(timer)
      timer = null
      clearFailureRetryTimer()
      offSignal()
      offStatus()
    }
  }
}

/** Resolve the athlete of a Polar webhook and start a sync for them. */
export async function processPolarWebhookJob(job: Pick<Job, 'id' | 'data'>) {
  const { type, payload, logId } = job.data

  console.log(
    chalk.cyan(`[PolarJob ${job.id}]`) + ` Processing Polar event ${type} (LogID: ${logId})`
  )

  try {
    // Polar sends a PING when the webhook is created. It has no user and nothing to sync.
    if (type === 'PING' || payload?.event === 'PING') {
      if (logId) await updateWebhookStatus(logId, 'PROCESSED', 'Ping received')
      return { handled: true, message: 'Ping received' }
    }

    const externalUserId = payload?.user_id
    const integration = externalUserId
      ? await prisma.integration.findFirst({
          where: { provider: 'polar', externalUserId: externalUserId.toString() }
        })
      : null

    if (!integration) {
      const message = externalUserId ? 'User not found' : 'Missing user_id'
      console.warn(`[PolarJob ${job.id}] No user found for polar payload`)
      if (logId) await updateWebhookStatus(logId, 'IGNORED', message)
      return { handled: false, message }
    }

    // The task syncs everything Polar has for the athlete, so the event details are not needed.
    const { userId } = integration
    await dispatchTask(
      'ingest-polar',
      { userId },
      { concurrencyKey: userId, tags: [`user:${userId}`] }
    )

    console.log(chalk.green(`[PolarJob ${job.id}] Triggered sync for user ${userId}`))
    if (logId) await updateWebhookStatus(logId, 'PROCESSED', 'Triggered sync')
    return { handled: true }
  } catch (error: any) {
    console.error(chalk.red(`[PolarJob ${job.id}] Failed:`), error)
    if (logId) await updateWebhookStatus(logId, 'FAILED', error.message || 'Unknown error')
    throw error
  }
}

/**
 * The log row of a job. A job that was queued without one gets a row in QUEUED, because the poller
 * would process a PENDING row once more. A retry of the job uses the same row.
 */
export async function ensureWebhookLog(
  job: Pick<Job, 'data' | 'updateData'>,
  row: Omit<Parameters<typeof logWebhookRequest>[0], 'status'>
): Promise<string | undefined> {
  if (job.data.logId) return job.data.logId
  const log = await logWebhookRequest({ ...row, status: 'QUEUED' })
  if (log) await job.updateData({ ...job.data, logId: log.id })
  return log?.id
}

async function findUserIdsByExternalIds(
  provider: string,
  externalIds: string[]
): Promise<Map<string, string>> {
  const uniqueIds = Array.from(new Set(externalIds.filter(Boolean)))
  if (uniqueIds.length === 0) return new Map()

  const rows = await prisma.integration.findMany({
    where: { provider, externalUserId: { in: uniqueIds } },
    select: { externalUserId: true, userId: true }
  })
  const map = new Map<string, string>()
  for (const row of rows) {
    if (row.externalUserId && !map.has(row.externalUserId)) {
      map.set(row.externalUserId, row.userId)
    }
  }
  return map
}

const findIntervalsUserId = async (athleteId: unknown) =>
  (
    await prisma.integration.findFirst({
      where: { provider: 'intervals', externalUserId: String(athleteId) },
      select: { userId: true }
    })
  )?.userId

/** Split a delivery of Intervals.icu into one job for each event of a connected athlete. */
export async function processIntervalsBulkJob(
  job: Pick<Job, 'id' | 'data' | 'updateData'>,
  queue: Pick<Queue, 'add'>
) {
  const { payload, headers } = job.data
  const events = payload.events || []

  // Redis-first requests need a parent log. SQL fallback requests already
  // have one and must keep that identity through terminal dispatch.
  const parentLogId = await ensureWebhookLog(job, {
    provider: 'intervals-bulk',
    eventType: events[0]?.type || 'UNKNOWN',
    payload,
    headers
  })

  const athleteIds = events
    .map((event: any) => event?.athlete_id)
    .filter((id: unknown): id is string | number => id !== undefined && id !== null && id !== '')
    .map((id: string | number) => String(id))

  let userIdByAthleteId: Map<string, string>
  try {
    userIdByAthleteId = await findUserIdsByExternalIds('intervals', athleteIds)
  } catch (error) {
    console.error(
      chalk.red(`[BulkJob ${job.id}] Failed to look up Intervals integrations:`),
      formatErrorMessage(error)
    )
    if (parentLogId) {
      await updateWebhookStatus(parentLogId, 'FAILED', formatErrorMessage(error))
    }
    throw error
  }

  let queuedCount = 0
  let orphanedCount = 0
  const errors: unknown[] = []
  for (const intervalEvent of events) {
    const { athlete_id, type: eventType } = intervalEvent
    if (!athlete_id) continue

    let childLogId: string | undefined
    try {
      const userId = userIdByAthleteId.get(String(athlete_id))
      if (!userId) {
        // Routine: the athlete deleted their account or unlinked Intervals.icu
        // and the provider is still sending events. Not a failure — keep it out
        // of the default log stream; the count is persisted on the parent log.
        orphanedCount++
        if (verboseWorkerLogs) {
          console.debug(
            chalk.gray(
              `[BulkJob ${job.id}] Skipping orphaned event, no integration for athlete_id: ${athlete_id}`
            )
          )
        }
        continue
      }

      // QUEUED keeps the poller away while the job below exists.
      const childLog = await logWebhookRequest({
        provider: 'intervals',
        eventType: eventType || 'UNKNOWN',
        payload: intervalEvent,
        headers,
        status: 'QUEUED'
      })
      childLogId = childLog?.id

      await queue.add(
        'intervals-webhook',
        { provider: 'intervals', type: eventType, userId, event: intervalEvent, logId: childLogId },
        {
          ...WEBHOOK_RETRY_OPTIONS.intervals,
          ...(childLogId && { jobId: webhookJobId(childLogId) })
        }
      )
      queuedCount++
    } catch (error) {
      console.error(
        chalk.red(`[BulkJob ${job.id}] Failed to queue an event:`),
        formatErrorMessage(error)
      )
      if (!childLogId) {
        errors.push(error)
        continue
      }
      // The event is stored, so the poller queues it later.
      queuedCount++
      await releaseClaimedWebhookLog(prisma, childLogId).catch((releaseError) =>
        console.error(
          chalk.red(`[BulkJob ${job.id}] Failed to release webhook log ${childLogId}:`),
          releaseError
        )
      )
    }
  }

  if (errors.length > 0) {
    if (parentLogId) {
      await updateWebhookStatus(
        parentLogId,
        'FAILED',
        errors.map((error) => formatErrorMessage(error)).join('; ')
      )
    }
    throw errors[0]
  }

  if (parentLogId) {
    await updateWebhookStatus(
      parentLogId,
      queuedCount > 0 ? 'PROCESSED' : 'IGNORED',
      orphanedCount > 0
        ? `Dispatched ${queuedCount} child events (${orphanedCount} orphaned, no integration)`
        : `Dispatched ${queuedCount} child events`
    )
  }
  return { queuedCount }
}

/** Process a single event of Intervals.icu. A job rebuilt from its log has no user yet. */
export async function processIntervalsWebhookJob(
  job: Pick<Job, 'id' | 'data'> & Partial<Pick<Job, 'attemptsMade' | 'timestamp'>>
) {
  const { type, event, logId } = job.data
  try {
    const userId = job.data.userId || (await findIntervalsUserId(event?.athlete_id))
    const result = userId
      ? await IntervalsService.processWebhookEvent(
          userId,
          type,
          event,
          ...(job.attemptsMade ? [{ logId, queuedAt: job.timestamp }] : [])
        )
      : { handled: false, message: 'User not found' }

    if (logId) {
      await updateWebhookStatus(logId, result.handled ? 'PROCESSED' : 'IGNORED', result.message)
    }
    return result
  } catch (error: any) {
    console.error(chalk.red(`[WebhookJob ${job.id}] Failed:`), formatErrorMessage(error))
    if (logId) await updateWebhookStatus(logId, 'FAILED', error.message || 'Unknown error')
    throw error
  }
}

function jobUserId(job: Job): string | undefined {
  const tag = job.data?.options?.tags?.find((value: string) => value.startsWith('user:'))
  return job.data?.payload?.userId || tag?.slice(5)
}

/**
 * Ends the report or recommendation of a job that has no attempt left. The task does this itself,
 * unless it failed before it could, and the open page would then wait for the result forever.
 */
async function failUnfinishedResult(job: Job) {
  const { reportId, recommendationId, automatic } = job.data?.payload ?? {}
  const userId = jobUserId(job)
  if (!userId) return
  if (typeof reportId === 'string') {
    const where = { id: reportId, userId, status: { in: ['PENDING', 'QUEUED', 'PROCESSING'] } }
    if (automatic && job.name === 'generate-weekly-report') {
      // Nobody asked for it, so the task leaves no failed one behind either.
      await prisma.report.deleteMany({ where })
      return
    }
    const { count } = await prisma.report.updateMany({ where, data: { status: 'FAILED' } })
    // Also for one that failed before: an earlier release may not have reached the database.
    const failed =
      count || (await prisma.report.count({ where: { id: reportId, userId, status: 'FAILED' } }))
    if (failed) await releaseReportUsage(reportId, { rethrow: true })
  } else if (typeof recommendationId === 'string') {
    const { count } = await activityRecommendationRepository.failUnfinished(
      recommendationId,
      userId
    )
    const failed =
      count ||
      (await prisma.activityRecommendation.count({
        where: { id: recommendationId, userId, status: 'FAILED' }
      }))
    if (failed) await releaseRecommendationUsage(recommendationId, { rethrow: true })
  }
}

/** The database that made the job fail may need a moment to come back. */
const RECONCILE_DELAYS_MS = [5_000, 30_000, 120_000]

async function reconcileFailedJob(job: Job, reconcile: (job: Job) => Promise<void>) {
  for (const delay of [...RECONCILE_DELAYS_MS, null]) {
    try {
      return await reconcile(job)
    } catch (error) {
      if (delay === null) {
        console.error('[TaskJob] Failed to reconcile failed job', job.id, error)
        return
      }
      await new Promise((resolve) => setTimeout(resolve, delay))
    }
  }
}

async function failStalledAnalysis(job: Job) {
  await failUnfinishedResult(job)
  const payload = job.data?.payload
  const userId = jobUserId(job)
  const unfinished = { in: ['PENDING', 'PROCESSING'] }
  if (job.name === 'analyze-workout' && typeof payload?.workoutId === 'string') {
    await prisma.workout.updateMany({
      where: { id: payload.workoutId, userId, aiAnalysisStatus: unfinished },
      data: { aiAnalysisStatus: 'FAILED' }
    })
  } else if (job.name === 'analyze-wellness' && typeof payload?.wellnessId === 'string') {
    await prisma.wellness.updateMany({
      where: { id: payload.wellnessId, userId, aiAnalysisStatus: unfinished },
      data: { aiAnalysisStatus: 'FAILED' }
    })
  }
}

export function handleMainTaskFailure(job: Job | undefined, err: Error) {
  const message = err?.message || 'Unknown error'
  if (message === 'job stalled more than allowable limit') {
    if (!job) return
    return reconcileFailedJob(job, failStalledAnalysis)
  }
  console.log(chalk.red(`[TaskJob ${job?.id}] has failed with: ${message}`))
  reportTaskFailure(job, err)
  // In the `failed` event `attemptsMade` already includes the attempt that just failed.
  const isFinal =
    err instanceof UnrecoverableError || (job?.attemptsMade ?? 0) >= (job?.opts?.attempts ?? 1)
  if (job && isFinal) return reconcileFailedJob(job, failUnfinishedResult)
}

function reportTaskFailure(job: Job | undefined, err: Error) {
  if (!shouldReportIntegrationErrorToSentry(err, job?.attemptsMade, job?.opts?.attempts)) return
  if (err && process.env.SENTRY_DSN) {
    Sentry.captureException(err, {
      tags: { worker: 'mainTaskWorker', taskId: job?.name, ...getGeminiErrorTags(err) },
      extra: { jobId: job?.id, attemptsMade: job?.attemptsMade }
    })
  }
}

/** How long a job of a full queue waits in Redis before it asks for a slot again. */
export const FULL_QUEUE_DELAY_MS = 10_000
/** The same for the limit of one user, who may be watching the screen for the result. */
export const FULL_USER_QUEUE_DELAY_MS = 5_000

/**
 * Runs at most `limit` pieces of work at a time for each key, within this process. Work that finds
 * no free slot waits for one, or is handed to `onFull` when that is given.
 *
 * With `acquireLock`, a limit of one holds across all worker processes for work that has an `onFull`.
 */
export function createKeyedLimiter(
  acquireLock?: (key: string) => Promise<(() => Promise<void>) | null>
) {
  const states = new Map<string, { active: number; waiters: Array<() => void> }>()
  return async <T>(
    key: string | undefined,
    limit: number,
    work: () => Promise<T>,
    onFull?: () => Promise<never>
  ) => {
    if (!key) return work()

    const state = states.get(key) || { active: 0, waiters: [] }
    states.set(key, state)
    // A finishing run hands its slot straight to the next waiter, so `active` does not move
    // and a run arriving in between cannot take the same slot.
    if (state.active >= limit) {
      if (onFull) return onFull()
      await new Promise<void>((resolve) => state.waiters.push(resolve))
    } else {
      state.active++
    }
    try {
      if (limit > 1 || !onFull || !acquireLock) return await work()
      const release = await acquireLock(key)
      if (!release) return await onFull()
      try {
        return await work()
      } finally {
        await release()
      }
    } finally {
      const next = state.waiters.shift()
      if (next) next()
      else if (--state.active === 0) states.delete(key)
    }
  }
}

/**
 * Resolves the scheduled run time of a BullMQ JobScheduler job.
 *
 * BullMQ sets `job.timestamp` to when the delayed job was created (the previous
 * occurrence, e.g. one hour earlier for an hourly cron), while `job.opts.prevMillis`
 * holds the actual scheduled execution time (`nextMillis`), and survives retries.
 */
export function resolveScheduledJobTimestamp(
  job: Pick<Job, 'timestamp' | 'delay' | 'processedOn' | 'opts'>
): Date {
  const prevMillis = (job.opts as { prevMillis?: number } | undefined)?.prevMillis
  if (typeof prevMillis === 'number' && Number.isFinite(prevMillis) && prevMillis > 0) {
    return new Date(prevMillis)
  }
  const delay =
    typeof job.opts?.delay === 'number' && job.opts.delay > 0
      ? job.opts.delay
      : typeof job.delay === 'number' && job.delay > 0
        ? job.delay
        : 0
  if (typeof job.timestamp === 'number' && Number.isFinite(job.timestamp) && delay > 0) {
    return new Date(job.timestamp + delay)
  }
  if (typeof job.processedOn === 'number' && Number.isFinite(job.processedOn)) {
    return new Date(job.processedOn)
  }
  return new Date(
    typeof job.timestamp === 'number' && Number.isFinite(job.timestamp) ? job.timestamp : Date.now()
  )
}

/** A single file or activity has a shorter time limit and somebody may be waiting for it. */
const LONG_IMPORT_SEC = 600
// Unique, because each worker process counts its own slots.
const IMPORT_SLOTS_KEY = `imports:${randomUUID()}`

export async function processMainTaskJob(
  job: Job,
  runWithConcurrencyKey: <T>(
    key: string | undefined,
    limit: number,
    work: () => Promise<T>,
    onFull?: () => Promise<never>
  ) => Promise<T>,
  token?: string,
  /** How many long imports may run in this process at once, so that other work finds a slot. */
  importLimit = 0
) {
  const taskId = job.name
  const scheduled = job.data?.schedule
  const payload = scheduled
    ? {
        scheduleId: scheduled.scheduleId,
        type: 'DECLARATIVE',
        timestamp: resolveScheduledJobTimestamp(job),
        timezone: scheduled.timezone || 'UTC',
        upcoming: []
      }
    : job.data?.payload
  const options = job.data?.options || {}
  const tags = Array.isArray(options.tags) ? options.tags : []
  const userTag = tags.find((tag: unknown) => typeof tag === 'string' && tag.startsWith('user:'))
  const userId = typeof userTag === 'string' ? userTag.slice('user:'.length) : null
  const runId = formatTaskRunId('redis', String(job.id))
  const publishRunning = async () => {
    if (!userId) return
    const now = Date.now()
    await recordUserRedisRun(userId, String(job.id), taskId, now).catch(() => {})
    await publishTaskRunUpdateEvent(userId, taskId, runId, {
      status: 'EXECUTING',
      startedAt: new Date(now).toISOString(),
      tags
    }).catch((error) => console.warn('[TaskWorker] Failed to publish running event:', error))
  }

  try {
    const queueScope = options.queueName
      ? `${options.queueName}:${options.concurrencyKey || 'global'}`
      : options.concurrencyKey
    const concurrencyLimit = Math.max(1, Number(options.concurrencyLimit) || 5)
    // A job over its limit goes back to Redis, without using up an attempt, so that this worker
    // slot can take other work. Otherwise the jobs of one user could hold all slots.
    const fullQueueDelayMs = options.concurrencyKey ? FULL_USER_QUEUE_DELAY_MS : FULL_QUEUE_DELAY_MS
    const deferJob = token
      ? async (): Promise<never> => {
          // After a failure, a delayed retry can be waiting for a slot or still in backoff.
          // BullMQ increments attemptsMade on failure, so this marker expires with the attempt.
          if (job.attemptsMade > 0 && job.data.slotWaitAttempt !== job.attemptsMade) {
            await job.updateData({ ...job.data, slotWaitAttempt: job.attemptsMade })
          }
          await job.moveToDelayed(Date.now() + fullQueueDelayMs, token)
          throw new DelayedError()
        }
      : undefined
    const runTask = () =>
      withTaskSlot(
        'redis',
        taskId,
        async () => {
          console.log(
            chalk.cyan(`[TaskJob ${job.id}]`) + ` Processing background task ${chalk.bold(taskId)}`
          )
          await publishRunning()
          return runWithDeadline(taskId, Number(options.maxDuration), (signal) =>
            executeRegisteredTask(taskId, payload, {
              runId,
              signal,
              updateRetryPayload: (payload) => job.updateData({ ...job.data, payload }),
              attemptNumber: job.attemptsMade + 1,
              maxAttempts: typeof job.opts.attempts === 'number' ? job.opts.attempts : 1,
              createdAt: new Date(job.timestamp),
              // A stalled job starts again without a higher attempt number.
              isRestart: job.stalledCounter > 0
            })
          )
        },
        { onFull: deferJob }
      )
    const isLongImport =
      taskId.startsWith('ingest-') && Number(options.maxDuration) > LONG_IMPORT_SEC
    const limitsImport = importLimit > 0 && deferJob && isLongImport
    const result = await runWithConcurrencyKey(
      queueScope,
      concurrencyLimit,
      limitsImport
        ? () => runWithConcurrencyKey(IMPORT_SLOTS_KEY, importLimit, runTask, deferJob)
        : runTask,
      deferJob
    )
    const finishedAt = new Date().toISOString()
    console.log(chalk.green(`[TaskJob ${job.id}] Completed task ${chalk.bold(taskId)}`))
    if (userId) {
      await markUserRedisRunInactive(userId, String(job.id), taskId).catch(() => {})
      await publishTaskRunUpdateEvent(userId, taskId, runId, {
        status: 'COMPLETED',
        startedAt: job.processedOn
          ? new Date(job.processedOn).toISOString()
          : new Date(job.timestamp).toISOString(),
        finishedAt,
        output: result,
        tags
      }).catch((error) => console.warn('[TaskWorker] Failed to publish completion event:', error))
    }
    return result
  } catch (error) {
    if (error instanceof DelayedError) throw error
    const configuredAttempts = typeof job.opts.attempts === 'number' ? job.opts.attempts : 1
    const isAbort = isAbortTaskError(error)
    const isFinalAttempt = isAbort || job.attemptsMade + 1 >= configuredAttempts
    if (userId) {
      if (isFinalAttempt) {
        await markUserRedisRunInactive(userId, String(job.id), taskId).catch(() => {})
      }
      await publishTaskRunUpdateEvent(userId, taskId, runId, {
        status: isFinalAttempt ? 'FAILED' : 'REATTEMPTING',
        startedAt: job.processedOn
          ? new Date(job.processedOn).toISOString()
          : new Date(job.timestamp).toISOString(),
        ...(isFinalAttempt ? { finishedAt: new Date().toISOString() } : {}),
        error: { message: error instanceof Error ? error.message : String(error) },
        tags
      }).catch((publishError) =>
        console.warn('[TaskWorker] Failed to publish failure event:', publishError)
      )
    }
    // BullMQ only skips the remaining attempts for its own error type.
    throw isAbort ? new UnrecoverableError((error as Error).message) : error
  }
}

/** Logged with the queue stats, so the lines before a crash show whether memory was growing. */
export function formatMemoryUsage(
  usage: Pick<NodeJS.MemoryUsage, 'rss' | 'heapUsed' | 'external'>,
  heapLimit: number
): string {
  const mb = (bytes: number) => Math.round(bytes / (1024 * 1024))
  return `heap ${mb(usage.heapUsed)}/${mb(heapLimit)}MB external ${mb(usage.external)}MB rss ${mb(usage.rss)}MB`
}

export const startCommand = new Command('start')
  .description('Start the webhook worker')
  .action(async () => {
    await ensureTaskHandlersRegistered()
    const taskDefinitions = getLoadedTaskDefinitions()
    const registeredTaskIds = new Set(getRegisteredTaskIds())
    const missingTaskIds = taskDefinitions
      .map((task) => task.id)
      .filter((taskId) => !registeredTaskIds.has(taskId))
    if (missingTaskIds.length > 0) {
      throw new Error(`Redis task handlers missing at worker startup: ${missingTaskIds.join(', ')}`)
    }
    if (process.env.SENTRY_DSN) {
      const workerTracesSampleRateRaw = process.env.SENTRY_WORKER_TRACES_SAMPLE_RATE
      const parsedWorkerTracesSampleRate =
        workerTracesSampleRateRaw !== undefined ? Number(workerTracesSampleRateRaw) : 0
      const workerTracesSampleRate =
        Number.isFinite(parsedWorkerTracesSampleRate) &&
        parsedWorkerTracesSampleRate >= 0 &&
        parsedWorkerTracesSampleRate <= 1
          ? parsedWorkerTracesSampleRate
          : 0

      Sentry.init({
        dsn: process.env.SENTRY_DSN,
        ...(process.env.SENTRY_RELEASE ? { release: process.env.SENTRY_RELEASE } : {}),
        environment: process.env.NODE_ENV || 'development',
        dataCollection: SENTRY_DATA_COLLECTION,
        // Streamed spans have no limit of 1,000 per transaction, and we already send many.
        traceLifecycle: 'static',
        tracesSampleRate: workerTracesSampleRate
      })
      console.log(chalk.green('✔ Sentry error tracking initialized for worker'))
    }

    const connectionString = process.env.REDIS_URL || 'redis://localhost:6379'
    const healthPort = parseInt(process.env.CW_WORKER_HEALTH_PORT || '8081')

    const heapLimitMb = Math.round(v8.getHeapStatistics().heap_size_limit / (1024 * 1024))
    console.log(chalk.blue.bold('Initializing Webhook Worker...'))
    console.log(
      chalk.gray(
        `V8 heap limit: ${heapLimitMb}MB (target ${WORKER_MAX_OLD_SPACE_SIZE_MB}MB via NODE_OPTIONS)`
      )
    )
    console.log(chalk.gray(`Using REDIS_URL connection string`))

    const connection = new IORedis(connectionString, {
      maxRetriesPerRequest: null, // Required by BullMQ
      retryStrategy: (times) => getRedisRetryDelay(times)
    })

    if (getTaskDriver() === 'redis') {
      const registeredCount = await registerScheduledTasks(mainTaskQueue, taskDefinitions)
      console.log(chalk.green(`✔ Registered ${registeredCount} Redis task schedules`))
    }

    const concurrency = parseInt(process.env.CW_WORKER_QUEUE_WEBHOOK_CONCURRENCY || '5')
    const streamConcurrency = parseInt(process.env.CW_WORKER_QUEUE_STREAM_CONCURRENCY || '2')
    let restartRequested = false
    const runWithConcurrencyKey = createKeyedLimiter((key) => acquireExclusiveLock(connection, key))

    const requestRestart = (reason: string, error?: unknown) => {
      if (restartRequested) return
      restartRequested = true

      console.error(chalk.red.bold(`[Worker] Restarting process: ${reason}`), error || '')
      setTimeout(() => process.exit(1), 100)
    }

    // --- Health Check Server ---
    const healthServer = http.createServer(async (req, res) => {
      if (req.url === '/api/health' && req.method === 'GET') {
        try {
          const [webhookCounts, pingCounts, streamCounts, mainTaskCounts] = await Promise.all([
            webhookQueue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed'),
            pingQueue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed'),
            streamsQueue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed'),
            mainTaskQueue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed')
          ])

          const status = {
            status: 'ok',
            worker: 'webhook-worker',
            timestamp: new Date().toISOString(),
            environment: process.env.NODE_ENV || 'development',
            redis: connection.status,
            queues: {
              webhook: webhookCounts,
              ping: pingCounts,
              streams: streamCounts,
              mainTasks: mainTaskCounts
            },
            config: {
              concurrency,
              streamConcurrency,
              healthPort
            }
          }

          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify(status))
        } catch (error: any) {
          res.writeHead(503, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ status: 'error', message: error.message }))
        }
      } else {
        res.writeHead(404)
        res.end()
      }
    })

    healthServer.listen(healthPort, '0.0.0.0', () => {
      console.log(chalk.green(`✔ Health server listening on port ${healthPort} (0.0.0.0)`))
    })

    // Redis Connection Logging
    connection.on('connect', () => {
      const options = connection.options
      const host = options.host
      const port = options.port
      const family = options.family
      const db = options.db
      const hasPassword = !!options.password
      const tls = !!options.tls

      console.log(chalk.green(`✔ Redis connected`))
      console.log(chalk.gray(`  Host: ${host}`))
      console.log(chalk.gray(`  Port: ${port}`))
      console.log(chalk.gray(`  Family: IPv${family}`))
      console.log(chalk.gray(`  Database: ${db}`))
      console.log(chalk.gray(`  TLS: ${tls ? 'Yes' : 'No'}`))
      console.log(chalk.gray(`  Password: ${hasPassword ? 'Yes' : 'No'}`))
    })
    connection.on('ready', () => console.log(chalk.green.bold('✔ Redis ready to accept commands')))
    connection.on('error', (err) =>
      console.warn(chalk.yellow.bold('⚠ Redis connection warning:'), err.message)
    )
    connection.on('reconnecting', () => console.log(chalk.yellow('↻ Redis reconnecting...')))
    connection.on('end', () => {
      console.log(chalk.red('Redis connection ended'))
      requestRestart('redis connection ended')
    })

    // --- Webhook Worker ---
    const webhookWorker = new Worker(
      'webhookQueue',
      async (job: Job) => {
        const { provider, logId } = job.data

        // Handle bulk ingest jobs from the async API endpoint
        if (provider === 'intervals-bulk') {
          return await processIntervalsBulkJob(job, webhookQueue)
        }

        if (provider === 'oauth-generic') {
          const { appName, logId, secretMatched } = job.data
          console.log(
            chalk.cyan(`[OAuthJob ${job.id}]`) +
              ` Received push for ${chalk.bold(appName)} (LogID: ${logId}). Secret Matched: ${secretMatched ? chalk.green('YES') : chalk.red('NO')}`
          )

          if (logId) {
            await updateWebhookStatus(logId, 'PROCESSED', `Captured data for ${appName}`)
          }
          return { handled: true, appName }
        }

        if (provider === 'whoop') {
          const { type, payload, headers } = job.data
          let { userId } = job.data

          // 1. Log if not already logged (e.g. from async endpoint)
          const logId = await ensureWebhookLog(job, {
            provider: 'whoop',
            eventType: payload?.type || 'UNKNOWN',
            payload,
            headers
          })

          console.log(
            chalk.cyan(`[WhoopJob ${job.id}]`) +
              ` Processing Whoop event ${type || payload?.type} (LogID: ${logId})`
          )

          // 2. Resolve User ID if missing
          if (!userId) {
            const externalUserId = payload?.user_id
            if (externalUserId) {
              const integration = await prisma.integration.findFirst({
                where: {
                  provider: 'whoop',
                  externalUserId: externalUserId.toString()
                }
              })
              userId = integration?.userId
            }
          }

          if (!userId) {
            console.warn(`[WhoopJob ${job.id}] No user found for whoop payload`)
            if (logId) await updateWebhookStatus(logId, 'IGNORED', 'User not found')
            return { handled: false, message: 'User not found' }
          }

          // 3. Process Event
          try {
            const eventType = type || payload?.type
            const result = await WhoopService.processWebhookEvent(userId, eventType, payload)

            console.log(chalk.green(`[WhoopJob ${job.id}] Completed: ${result.message}`))

            if (logId) {
              await updateWebhookStatus(logId, 'PROCESSED', result.message)
            }
            return result
          } catch (error: any) {
            console.error(chalk.red(`[WhoopJob ${job.id}] Failed:`), error)
            if (logId) {
              await updateWebhookStatus(logId, 'FAILED', error.message || 'Unknown error')
            }
            throw error
          }
        }

        if (provider === 'oura') {
          const { type, payload, headers } = job.data
          let { userId } = job.data

          const logId = await ensureWebhookLog(job, {
            provider: 'oura',
            eventType: payload?.event_type || type || 'UNKNOWN',
            payload,
            headers
          })

          console.log(
            chalk.cyan(`[OuraJob ${job.id}]`) +
              ` Processing Oura event ${type || payload?.event_type} (LogID: ${logId})`
          )

          if (!userId) {
            const externalUserId = payload?.user_id
            if (externalUserId) {
              const integration = await prisma.integration.findFirst({
                where: {
                  provider: 'oura',
                  externalUserId: externalUserId.toString()
                }
              })
              userId = integration?.userId
            }
          }

          if (!userId) {
            console.warn(`[OuraJob ${job.id}] No user found for oura payload`)
            if (logId) await updateWebhookStatus(logId, 'IGNORED', 'User not found')
            return { handled: false, message: 'User not found' }
          }

          try {
            // OuraService.processWebhookEvent expects (userId, type, payload)
            const eventType = type || payload?.event_type
            const result = await OuraService.processWebhookEvent(userId, eventType, payload)

            console.log(chalk.green(`[OuraJob ${job.id}] Completed: ${result.message}`))
            if (logId) await updateWebhookStatus(logId, 'PROCESSED', result.message)
            return result
          } catch (error: any) {
            if (isIntegrationAuthError(error)) {
              // Oura keeps sending until the athlete reconnects, and the connection says so.
              console.warn(`[OuraJob ${job.id}] Skipped: the athlete has to reconnect Oura`)
              if (logId) await updateWebhookStatus(logId, 'IGNORED', error.message)
              return { handled: false, message: error.message }
            }
            console.error(chalk.red(`[OuraJob ${job.id}] Failed:`), error)
            if (logId) await updateWebhookStatus(logId, 'FAILED', error.message || 'Unknown error')
            throw error
          }
        }

        if (provider === 'polar') {
          return await processPolarWebhookJob(job)
        }

        if (provider === 'strava') {
          const { type, payload, headers } = job.data
          let { userId } = job.data

          const logId = await ensureWebhookLog(job, {
            provider: 'strava',
            eventType: payload?.object_type
              ? `${payload.object_type}:${payload.aspect_type}`
              : type || 'UNKNOWN',
            payload,
            headers
          })

          console.log(
            chalk.cyan(`[StravaJob ${job.id}]`) +
              ` Processing Strava event ${type || payload?.object_type + ':' + payload?.aspect_type} (LogID: ${logId})`
          )

          if (!userId) {
            const externalUserId = payload?.owner_id
            if (externalUserId) {
              const integration = await prisma.integration.findFirst({
                where: {
                  provider: 'strava',
                  externalUserId: externalUserId.toString()
                }
              })
              userId = integration?.userId
            }
          }

          if (!userId) {
            // Routine: Strava keeps delivering events for athletes who deleted their
            // account or revoked the connection. Not a failure — the IGNORED webhook
            // log below is the durable record, so keep it out of the default stream.
            if (verboseWorkerLogs) {
              console.debug(
                chalk.gray(`[StravaJob ${job.id}] Skipping orphaned event, no user for payload`)
              )
            }
            if (logId) await updateWebhookStatus(logId, 'IGNORED', 'User not found')
            return { handled: false, message: 'User not found' }
          }

          try {
            const eventType = type || `${payload.object_type}:${payload.aspect_type}`
            const result = await processStravaWebhookEvent(userId, eventType, payload)

            console.log(chalk.green(`[StravaJob ${job.id}] Completed: ${result.message}`))
            if (logId) await updateWebhookStatus(logId, 'PROCESSED', result.message)
            return result
          } catch (error: any) {
            console.error(chalk.red(`[StravaJob ${job.id}] Failed:`), error)
            if (logId) await updateWebhookStatus(logId, 'FAILED', error.message || 'Unknown error')
            throw error
          }
        }

        if (provider === 'resend') {
          const { type, data, createdAt, logId } = job.data

          if (verboseWorkerLogs) {
            console.log(
              chalk.cyan(`[ResendJob ${job.id}]`) +
                ` Processing Resend event ${type} (LogID: ${logId})`
            )
          }

          try {
            const result = await ResendService.processWebhookEvent(type, data, createdAt)

            if (verboseWorkerLogs) {
              console.log(chalk.green(`[ResendJob ${job.id}] Completed: ${result.message}`))
            }
            if (logId) await updateWebhookStatus(logId, 'PROCESSED', result.message)
            return result
          } catch (error: any) {
            console.error(chalk.red(`[ResendJob ${job.id}] Failed:`), error)
            if (logId) await updateWebhookStatus(logId, 'FAILED', error.message || 'Unknown error')
            throw error
          }
        }

        if (provider === 'garmin') {
          const { payload, headers, query, adminRetry } = job.data

          // A retry of the admin events without a log does not get one of its own.
          const logId = adminRetry
            ? job.data.logId
            : await ensureWebhookLog(job, {
                provider: 'garmin',
                eventType: 'PUSH',
                payload,
                headers,
                query
              })

          console.log(
            chalk.cyan(`[GarminJob ${job.id}]`) + ` Processing Garmin event PUSH (LogID: ${logId})`
          )

          try {
            const result = await GarminService.processWebhookEvent(payload, {
              query,
              headers,
              updateRetryPayload: (payload) => job.updateData({ ...job.data, payload }),
              // A retry is repeated by its own job attempts.
              retryAdminEvents:
                adminRetry || job.attemptsMade > 0
                  ? undefined
                  : (events) => queueGarminAdminRetry(webhookQueue, events, logId)
            })

            console.log(chalk.green(`[GarminJob ${job.id}] Completed: ${result.message}`))
            if (logId) {
              await updateWebhookStatus(
                logId,
                result.handled ? 'PROCESSED' : 'IGNORED',
                result.message
              )
            }
            return result
          } catch (error: any) {
            console.error(chalk.red(`[GarminJob ${job.id}] Failed:`), error)
            if (logId) await updateWebhookStatus(logId, 'FAILED', error.message || 'Unknown error')
            throw error
          }
        }

        if (provider === 'intervals') {
          return await processIntervalsWebhookJob(job)
        }

        const unknownProvider = new Error(`Unknown provider: ${provider}`)
        console.error(chalk.red(`[WebhookJob ${job.id}] Failed:`), unknownProvider.message)
        if (logId) await updateWebhookStatus(logId, 'FAILED', unknownProvider.message)
        throw unknownProvider
      },
      { connection, concurrency }
    )

    webhookWorker.on('ready', () => {
      console.log(chalk.green.bold('🚀 Webhook Worker listening on "webhookQueue"'))
      console.log(chalk.white(`   Concurrency: ${chalk.yellow(concurrency)}`))
    })

    webhookWorker.on('failed', (job, err) => {
      const message = err?.message || 'Unknown error'
      if (message === 'job stalled more than allowable limit') return
      console.log(chalk.red(`[WebhookJob ${job?.id}] has failed with: ${message}`))
    })

    webhookWorker.on('error', (err) => {
      console.error(chalk.red.bold('Webhook Worker error:'), err)
      if (isRedisConnectionError(err)) {
        requestRestart('webhook worker lost redis connectivity', err)
      }
    })

    // --- Webhook Log Poller ---
    // Wakes immediately on Redis signals from webhook ingestion and keeps an adaptive
    // fallback timer (30 s when Redis pub/sub is connected, 5 s when disconnected).
    const pollWebhooks = createWebhookPoller(prisma, webhookQueue, requestRestart)
    void startRealtimeSubscription()
    const webhookPollScheduler = createWebhookPollScheduler({
      poll: pollWebhooks,
      isSignalChannelReady: isRealtimeSubscribed,
      onSignal: (listener) => onRealtimeSignal(WEBHOOK_PENDING_SIGNAL, listener),
      onStatusChange: onRealtimeSubscriptionStatus
    })
    webhookPollScheduler.wake()

    const recoverStaleWebhookLogs = createStaleWebhookRecovery(webhookQueue, connection)
    const staleWebhookInterval = setInterval(async () => {
      try {
        const recovered = await recoverStaleWebhookLogs()
        if (recovered > 0) {
          console.warn(chalk.yellow(`[Poller] Recovered ${recovered} webhooks without a job`))
        }
      } catch (err) {
        console.error(chalk.red('[Poller] Failed to recover webhooks without a job:'), err)
      }
      try {
        await recoverInterruptedTelegramReplies()
      } catch {
        console.error(chalk.red('[Poller] Failed to recover Telegram replies'))
      }
    }, 60_000)

    const pingWorker = new Worker(
      'pingQueue',
      async (job: Job) => {
        const { provider } = job.data
        console.log(
          chalk.cyan(`[PingJob ${job.id}]`) +
            ` Processing ping...
`
        )

        if (provider === 'ping') {
          console.log(chalk.green(`[PingJob ${job.id}] PONG! Ping received successfully.`))
          return { handled: true, message: 'PONG' }
        }
        throw new Error(`Unknown provider for ping queue: ${provider}`)
      },
      { connection, concurrency: 1 }
    )

    pingWorker.on('ready', () => {
      console.log(chalk.green.bold('🚀 Ping Worker listening on "pingQueue"'))
    })

    pingWorker.on('failed', (job, err) => {
      console.log(chalk.red(`[PingJob ${job?.id}] has failed with: ${err?.message}`))
    })

    pingWorker.on('error', (err) => {
      console.error(chalk.red.bold('Ping Worker error:'), err)
      if (isRedisConnectionError(err)) {
        requestRestart('ping worker lost redis connectivity', err)
      }
    })

    const streamsWorker = new Worker(
      'streamsQueue',
      async (job: Job) => {
        const { userId, workoutId, activityId } = job.data

        if (!userId || !workoutId || !activityId) {
          throw new Error('Missing stream sync job payload')
        }

        console.log(
          chalk.cyan(`[StreamJob ${job.id}]`) +
            ` Syncing Intervals streams for activity ${activityId} (workout ${workoutId})`
        )

        const result = await IntervalsService.syncActivityStream(userId, workoutId, activityId)

        console.log(
          chalk.green(`[StreamJob ${job.id}] Completed stream sync for activity ${activityId}`)
        )

        return { workoutId, activityId, hasStreamData: result !== null }
      },
      { connection, concurrency: streamConcurrency }
    )

    streamsWorker.on('ready', () => {
      console.log(chalk.green.bold('🚀 Streams Worker listening on "streamsQueue"'))
      console.log(chalk.white(`   Concurrency: ${chalk.yellow(streamConcurrency)}`))
    })

    streamsWorker.on('failed', (job, err) => {
      const message = err?.message || 'Unknown error'
      if (message === 'job stalled more than allowable limit') return
      console.log(chalk.red(`[StreamJob ${job?.id}] has failed with: ${message}`))
    })

    streamsWorker.on('error', (err) => {
      console.error(chalk.red.bold('Streams Worker error:'), err)
      if (isRedisConnectionError(err)) {
        requestRestart('streams worker lost redis connectivity', err)
      }
    })

    const taskConcurrency = parseInt(process.env.CW_WORKER_QUEUE_TASK_CONCURRENCY || '3')
    // Below two, the shared lock of a single slot would hold back the other worker processes.
    const importLimit = taskConcurrency > 2 ? taskConcurrency - 1 : 0
    const mainTaskWorker = new Worker(
      'mainTaskQueue',
      (job: Job, token?: string) =>
        processMainTaskJob(job, runWithConcurrencyKey, token, importLimit),
      {
        connection,
        concurrency: taskConcurrency,
        settings: { backoffStrategy: redisBackoffStrategy }
      }
    )

    mainTaskWorker.on('ready', () => {
      console.log(chalk.green.bold('🚀 Main Task Worker listening on "mainTaskQueue"'))
      console.log(chalk.white(`   Concurrency: ${chalk.yellow(taskConcurrency)}`))
      void touchUserRunIndex(connection as any).catch(() => {})
    })

    mainTaskWorker.on('failed', handleMainTaskFailure)

    mainTaskWorker.on('error', (err) => {
      console.error(chalk.red.bold('Main Task Worker error:'), err)
      if (isRedisConnectionError(err)) {
        requestRestart('main task worker lost redis connectivity', err)
      }
    })

    // Stats Reporter
    const statsInterval = setInterval(async () => {
      try {
        void touchUserRunIndex(connection as any).catch(() => {})
        const counts = await webhookQueue.getJobCounts(
          'waiting',
          'active',
          'completed',
          'failed',
          'delayed'
        )
        const pingCounts = await pingQueue.getJobCounts('waiting', 'active', 'completed', 'failed')
        const streamCounts = await streamsQueue.getJobCounts(
          'waiting',
          'active',
          'completed',
          'failed'
        )
        const mainTaskCounts = await mainTaskQueue.getJobCounts(
          'waiting',
          'active',
          'completed',
          'failed'
        )

        console.log(
          chalk.gray('[Stats] ') +
            chalk.bold('Webhook: ') +
            `W:${counts.waiting} A:${counts.active} C:${counts.completed} F:${counts.failed}` +
            chalk.gray(' | ') +
            chalk.bold('Ping: ') +
            `W:${pingCounts.waiting} A:${pingCounts.active} C:${pingCounts.completed} F:${pingCounts.failed}` +
            chalk.gray(' | ') +
            chalk.bold('Streams: ') +
            `W:${streamCounts.waiting} A:${streamCounts.active} C:${streamCounts.completed} F:${streamCounts.failed}` +
            chalk.gray(' | ') +
            chalk.bold('Tasks: ') +
            `W:${mainTaskCounts.waiting} A:${mainTaskCounts.active} C:${mainTaskCounts.completed} F:${mainTaskCounts.failed}` +
            chalk.gray(' | ') +
            chalk.bold('Memory: ') +
            formatMemoryUsage(process.memoryUsage(), v8.getHeapStatistics().heap_size_limit)
        )
      } catch (err) {
        console.error(chalk.red('Failed to fetch queue stats:'), err)
        if (isRedisConnectionError(err)) {
          requestRestart('queue stats reporter lost redis connectivity', err)
        }
      }
    }, 30000) // Every 30 seconds

    const stopHeartbeat = startWorkerHeartbeat(connection, [
      webhookWorker,
      pingWorker,
      streamsWorker,
      mainTaskWorker
    ])

    // Graceful shutdown
    let shuttingDown = false
    const shutdown = async (signal: string) => {
      // Ctrl+C reaches the worker twice: from the terminal and from its parent process.
      if (shuttingDown) return
      shuttingDown = true
      console.log(
        chalk.yellow(`
      Received ${signal}. Shutting down workers...
`)
      )
      clearInterval(statsInterval)
      webhookPollScheduler.stop()
      clearInterval(staleWebhookInterval)
      stopHeartbeat()
      await stopRealtimeSubscription()

      try {
        healthServer.close()
        console.log(chalk.gray('Health server closed.'))

        await Promise.all([
          webhookWorker.close(),
          pingWorker.close(),
          streamsWorker.close(),
          mainTaskWorker.close()
        ])
        console.log(chalk.gray('Workers closed.'))

        await Promise.all([
          webhookQueue.close(),
          pingQueue.close(),
          streamsQueue.close(),
          mainTaskQueue.close()
        ])
        console.log(chalk.gray('Queues closed.'))

        await connection.quit()
        console.log(chalk.gray('Redis connection closed.'))

        await prisma.$disconnect()
        console.log(chalk.gray('Prisma disconnected.'))

        process.exit(0)
      } catch (err) {
        console.error(chalk.red('Error during shutdown:'), err)
        process.exit(1)
      }
    }

    process.on('SIGINT', () => shutdown('SIGINT'))
    process.on('SIGTERM', () => shutdown('SIGTERM'))
  })
