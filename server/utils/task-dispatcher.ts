import { setTimeout as wait } from 'node:timers/promises'
import { acquireExclusiveLock } from './exclusive-lock'
import { createHash, randomUUID } from 'node:crypto'
import { runs, tasks } from '@trigger.dev/sdk/v3'
import type { Job, JobsOptions } from 'bullmq'
import { getRedisConnection, mainTaskQueue } from './queue'
import { runDayTag } from './run-day-tag'
import { executeRegisteredTask, getCurrentTaskExecution, hasTaskHandler } from './task-registry'
import { isRunFresh, safeTriggerTask } from './trigger-check'
import { getRetryDelayMs, isAbortTaskError, runWithDeadline } from './task-retry'
import taskManifest from './task-manifest.json' with { type: 'json' }

export type TaskQueueDriver = 'trigger' | 'redis' | 'inline'

export interface TaskDispatchOptions {
  id?: string
  /** Share concurrent dispatches without retaining a completed job. */
  activeKey?: string
  idempotencyKey?: string
  idempotencyKeyTTL?: string
  delay?: number | string
  /** Postpone the pending run with this key instead of adding another one. */
  debounce?: { key: string; delaySec: number }
  concurrencyKey?: string
  tags?: string[]
  retry?: {
    maxAttempts?: number
  }
}

export interface TaskRunRecord {
  id: string
  taskIdentifier: string
  status: string
  startedAt: string
  finishedAt?: string
  output?: unknown
  error?: { message: string } | unknown
  isTest?: boolean
  tags: string[]
}

const ACTIVE_RUN_STATUSES = new Set([
  'EXECUTING',
  'QUEUED',
  'DEQUEUED',
  'WAITING',
  'WAITING_FOR_DEPLOY',
  'REATTEMPTING',
  'FROZEN',
  'PENDING_VERSION',
  'DELAYED'
])

export type TaskRunOutcome = 'running' | 'completed' | 'failed' | 'unknown'

/** What a run's status means for someone waiting for it. Every other way to end is a failure. */
export function getTaskRunOutcome(status?: string): TaskRunOutcome {
  if (!status || status === 'UNKNOWN' || status === 'NOT_FOUND') return 'unknown'
  if (ACTIVE_RUN_STATUSES.has(status)) return 'running'
  return status === 'COMPLETED' || status === 'SUCCESS' ? 'completed' : 'failed'
}

const REDIS_RUN_PREFIX = 'redis:'
const INLINE_RUN_PREFIX = 'inline:'
const DEFAULT_REDIS_ATTEMPTS = 3
const DEFAULT_REDIS_BACKOFF_MS = 1000
const USER_RUN_INDEX_MAX_SIZE = 200
const USER_RUN_INDEX_TTL_SEC = 7 * 24 * 60 * 60
const USER_ACTIVE_RUN_INDEX_TTL_SEC = 24 * 60 * 60
export const USER_RUNS_SINCE_KEY = 'cw:user-runs-since'
/**
 * Only the worker's heartbeat keeps the key alive. A version without the index doesn't, so after a
 * rollback the key is gone in time and the index counts as incomplete again.
 */
export const USER_RUNS_SINCE_TTL_SEC = 10 * 60
export const USER_RUNS_INDEX_WARMUP_MS = 24 * 60 * 60 * 1000

type UserRunIndexRedis = {
  status?: string
  get: (key: string) => Promise<string | null>
  set: (...args: any[]) => Promise<unknown>
  zadd: (...args: any[]) => Promise<unknown>
  zrevrange: (key: string, start: number, stop: number) => Promise<string[]>
  zrem: (key: string, ...members: string[]) => Promise<unknown>
  zremrangebyrank: (key: string, start: number, stop: number) => Promise<unknown>
  expire: (key: string, seconds: number) => Promise<unknown>
  sadd: (key: string, ...members: string[]) => Promise<unknown>
  srem: (key: string, ...members: string[]) => Promise<unknown>
  smembers: (key: string) => Promise<string[]>
}

const userRunsIndexKey = (userId: string) => `cw:user-runs:${userId}`
const userActiveRunsIndexKey = (userId: string) => `cw:user-active-runs:${userId}`
const activeRunMember = (taskIdentifier: string, jobId: string) => `${taskIdentifier}\0${jobId}`

function extractUserIdsFromTags(tags?: string[]): string[] {
  if (!Array.isArray(tags)) return []
  const ids = new Set<string>()
  for (const tag of tags) {
    if (typeof tag === 'string' && tag.startsWith('user:')) {
      const id = tag.slice('user:'.length)
      if (id) ids.add(id)
    }
  }
  return Array.from(ids)
}

function getUserRunIndexClient(): UserRunIndexRedis | null {
  return getRedisConnection() as unknown as UserRunIndexRedis | null
}

async function touchUserRunsSince(client: UserRunIndexRedis, nowMs: number): Promise<void> {
  const created = await client.set(
    USER_RUNS_SINCE_KEY,
    String(nowMs),
    'EX',
    USER_RUNS_SINCE_TTL_SEC,
    'NX'
  )
  if (!created) {
    await client.expire(USER_RUNS_SINCE_KEY, USER_RUNS_SINCE_TTL_SEC)
  }
}

export async function touchUserRunIndex(clientOverride?: UserRunIndexRedis | null): Promise<void> {
  const client = clientOverride ?? getUserRunIndexClient()
  if (!client || (client.status && client.status !== 'ready')) return
  await touchUserRunsSince(client, Date.now())
}

async function isUserRunIndexWarm(client: UserRunIndexRedis): Promise<boolean> {
  const raw = await client.get(USER_RUNS_SINCE_KEY)
  if (!raw) return false
  const sinceMs = Number(raw)
  if (!Number.isFinite(sinceMs)) return false
  return Date.now() - sinceMs >= USER_RUNS_INDEX_WARMUP_MS
}

export async function recordUserRedisRun(
  userId: string,
  jobId: string,
  taskIdentifier: string,
  timestampMs = Date.now(),
  options?: { markActive?: boolean }
): Promise<void> {
  const client = getUserRunIndexClient()
  if (!client) return
  const key = userRunsIndexKey(userId)
  const ops: Promise<unknown>[] = [
    client.zadd(key, timestampMs, jobId),
    client.zremrangebyrank(key, 0, -(USER_RUN_INDEX_MAX_SIZE + 1)),
    client.expire(key, USER_RUN_INDEX_TTL_SEC)
  ]
  if (options?.markActive !== false) {
    const activeKey = userActiveRunsIndexKey(userId)
    ops.push(
      client.sadd(activeKey, activeRunMember(taskIdentifier, jobId)),
      client.expire(activeKey, USER_ACTIVE_RUN_INDEX_TTL_SEC)
    )
  }
  await Promise.all(ops)
}

export async function markUserRedisRunInactive(
  userId: string,
  jobId: string,
  taskIdentifier: string
): Promise<void> {
  const client = getUserRunIndexClient()
  if (!client) return
  await client.srem(userActiveRunsIndexKey(userId), activeRunMember(taskIdentifier, jobId))
}

async function removeUserRedisRunFromIndex(
  userId: string,
  jobId: string,
  taskIdentifier: string
): Promise<void> {
  const client = getUserRunIndexClient()
  if (!client) return
  await Promise.all([
    client.zrem(userRunsIndexKey(userId), jobId),
    client.srem(userActiveRunsIndexKey(userId), activeRunMember(taskIdentifier, jobId))
  ])
}

const inlineRuns = new Map<string, TaskRunRecord>()
type TaskDefinition = {
  id: string
  maxDuration?: number
  retry?: {
    maxAttempts?: number
    factor?: number
    minTimeoutInMs?: number
    maxTimeoutInMs?: number
    randomize?: boolean
  }
  queue?: { name?: string; concurrencyLimit?: number }
  schedule?: { cron: string; timezone?: string }
}
const taskDefinitionById = new Map(
  (taskManifest as TaskDefinition[]).map((definition) => [definition.id, definition] as const)
)

function getTaskDefinition(taskIdentifier: string): TaskDefinition | undefined {
  return taskDefinitionById.get(taskIdentifier)
}

const inlineSlots = new Set<string>()

// A child runs in its parent's worker slot. Only the provider permit is shared with queued jobs.
export async function withTaskSlot<T>(
  driver: TaskQueueDriver,
  taskId: string,
  work: () => Promise<T>,
  { signal, onFull }: { signal?: AbortSignal; onFull?: () => Promise<never> } = {}
) {
  const queue = getTaskDefinition(taskId)?.queue
  if (queue?.name !== 'withings-ingestion' || !queue.concurrencyLimit) return work()

  for (;;) {
    signal?.throwIfAborted()
    for (let i = 0; i < queue.concurrencyLimit; i++) {
      const key = queue.name + ':' + i
      let release
      if (driver === 'redis') {
        release = await acquireExclusiveLock(getRedisConnection(), key)
        if (!release) continue
      } else {
        if (inlineSlots.has(key)) continue
        inlineSlots.add(key)
        release = () => inlineSlots.delete(key)
      }
      try {
        return await work()
      } finally {
        await release()
      }
    }
    if (onFull) return onFull()
    await wait(250, undefined, { signal })
  }
}

/**
 * BullMQ's own exponential backoff cannot express a task's retry settings, so tasks that have
 * them use a custom strategy, which the worker resolves through this function.
 */
export function getRedisBackoff(definition?: TaskDefinition): { type: string; delay?: number } {
  return definition?.retry
    ? { type: 'task' }
    : { type: 'exponential', delay: DEFAULT_REDIS_BACKOFF_MS }
}

export function redisBackoffStrategy(
  attemptsMade: number,
  _type?: string,
  _error?: Error,
  job?: { name?: string }
): number {
  return getRetryDelayMs(getTaskDefinition(job?.name || '')?.retry || {}, attemptsMade)
}

/** Resolves the configured backend used for newly dispatched tasks. */
export function getTaskDriver(): TaskQueueDriver {
  const envDriver = process.env.TASK_QUEUE_DRIVER?.toLowerCase()
  if (envDriver === 'trigger' || envDriver === 'redis' || envDriver === 'inline') {
    return envDriver
  }

  if (process.env.TRIGGER_SECRET_KEY && process.env.E2E_MODE !== 'true') {
    return 'trigger'
  }

  return 'redis'
}

export function formatTaskRunId(driver: TaskQueueDriver, rawId: string): string {
  if (driver === 'redis') return `${REDIS_RUN_PREFIX}${rawId}`
  if (driver === 'inline') return `${INLINE_RUN_PREFIX}${rawId}`
  return rawId
}

export function parseTaskRunId(runId: string): { driver: TaskQueueDriver; rawId: string } {
  if (runId.startsWith(REDIS_RUN_PREFIX)) {
    return { driver: 'redis', rawId: runId.slice(REDIS_RUN_PREFIX.length) }
  }
  if (runId.startsWith(INLINE_RUN_PREFIX)) {
    return { driver: 'inline', rawId: runId.slice(INLINE_RUN_PREFIX.length) }
  }
  // Trigger.dev run IDs are already persisted throughout the application. Keep
  // them readable after switching the default dispatcher to Redis.
  if (runId.startsWith('run_')) return { driver: 'trigger', rawId: runId }
  return { driver: getTaskDriver(), rawId: runId }
}

function parseDelay(delay: number | string): number {
  if (typeof delay === 'number') return Math.max(0, delay)

  const value = delay.trim().toLowerCase()
  const match = value.match(/^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)?$/)
  if (!match) throw new Error(`Unsupported task delay: ${delay}`)

  const amount = Number(match[1])
  const multiplier =
    match[2] === 'd'
      ? 86_400_000
      : match[2] === 'h'
        ? 3_600_000
        : match[2] === 'm'
          ? 60_000
          : match[2] === 's'
            ? 1000
            : 1
  return Math.round(amount * multiplier)
}

function buildRedisJobId(taskIdentifier: string, requestedId?: string): string | undefined {
  if (!requestedId) return undefined
  const digest = createHash('sha256')
    .update(`${taskIdentifier}\0${requestedId}`)
    .digest('hex')
    .slice(0, 32)
  return `${taskIdentifier.replace(/[^a-zA-Z0-9_-]/g, '-')}-${digest}`
}

function toTriggerOptions(options?: TaskDispatchOptions) {
  if (!options) return undefined
  const triggerOptions: Record<string, unknown> = {
    ...options,
    ...(options.id ? { idempotencyKey: options.id } : {})
  }
  delete triggerOptions.id
  // Trigger.dev reads a bare number as a date in 1970 and starts the run at once.
  if (typeof options.delay === 'number') {
    triggerOptions.delay = new Date(Date.now() + options.delay)
  }
  if (options.debounce) {
    triggerOptions.debounce = {
      key: options.debounce.key,
      delay: `${options.debounce.delaySec}s`
    }
  }
  return triggerOptions
}

function normalizeRedisStatus(state: string): string {
  switch (state) {
    case 'active':
      return 'EXECUTING'
    case 'waiting':
    case 'waiting-children':
      return 'QUEUED'
    case 'delayed':
      return 'DELAYED'
    case 'paused':
      return 'FROZEN'
    case 'completed':
      return 'COMPLETED'
    case 'failed':
      return 'FAILED'
    default:
      return state.toUpperCase()
  }
}

function redisJobTags(job: Job): string[] {
  const tags = job.data?.options?.tags
  return Array.isArray(tags) ? tags.filter((tag): tag is string => typeof tag === 'string') : []
}

async function redisJobToRun(job: Job): Promise<TaskRunRecord> {
  const state = await job.getState()
  if (!job.finishedOn && (state === 'completed' || state === 'failed')) {
    // It finished after we read it, so our copy has no result yet.
    job = (await mainTaskQueue.getJob(String(job.id))) ?? job
  }
  // A job that waits for a slot of its user was picked up before, but has not started.
  // An initial scheduled delay has no pickup time. Backoff consumes an attempt,
  // while a worker that only moved the job aside for a slot consumes none.
  const waitingForSlot =
    state === 'delayed' &&
    job.processedOn != null &&
    (job.attemptsMade === 0 || job.data?.slotWaitAttempt === job.attemptsMade)
  const hasStarted = state === 'active' || Boolean(job.finishedOn)
  const startedAtMs = (hasStarted && job.processedOn) || job.timestamp
  return {
    id: formatTaskRunId('redis', String(job.id)),
    taskIdentifier: job.name,
    status: waitingForSlot ? 'QUEUED' : normalizeRedisStatus(state),
    startedAt: new Date(startedAtMs).toISOString(),
    ...(job.finishedOn ? { finishedAt: new Date(job.finishedOn).toISOString() } : {}),
    ...(job.returnvalue !== undefined ? { output: job.returnvalue } : {}),
    ...(job.failedReason ? { error: { message: job.failedReason } } : {}),
    tags: redisJobTags(job)
  }
}

const dispatching = new Map<string, Promise<{ id: string }>>()

/** Dispatches a task through Trigger.dev, Redis/BullMQ, or the in-process registry. */
export async function dispatchTask(
  taskIdentifier: string,
  payload: any,
  options?: TaskDispatchOptions
): Promise<{ id: string }> {
  const driver = getTaskDriver()

  if (options?.activeKey && driver !== 'redis') {
    const { activeKey, ...rest } = options
    const key = taskIdentifier + ':' + activeKey
    const pending = dispatching.get(key)
    if (pending) return pending
    const request = dispatchTask(taskIdentifier, payload, rest)
    dispatching.set(key, request)
    try {
      return await request
    } finally {
      dispatching.delete(key)
    }
  }

  if (driver === 'trigger') {
    const triggerOptions = toTriggerOptions(options)
    return await safeTriggerTask(taskIdentifier, payload, triggerOptions)
  }

  if (driver === 'redis') {
    const definition = getTaskDefinition(taskIdentifier)
    if (!definition) {
      throw new Error(`Task is not available with the Redis driver: ${taskIdentifier}`)
    }
    const requestedId = options?.id || options?.idempotencyKey
    const redisId = buildRedisJobId(taskIdentifier, requestedId)
    const debounceMs = options?.debounce && options.debounce.delaySec * 1000
    const jobOptions: JobsOptions = {
      ...(options?.debounce && debounceMs
        ? {
            delay: debounceMs,
            deduplication: {
              id: buildRedisJobId(taskIdentifier, options.debounce.key)!,
              // Ends before the job starts, so that a later dispatch is never lost to a running job.
              ttl: debounceMs - 1000,
              extend: true,
              replace: true
            }
          }
        : options?.idempotencyKeyTTL && redisId
          ? {
              deduplication: {
                id: redisId,
                ttl: parseDelay(options.idempotencyKeyTTL)
              }
            }
          : { jobId: redisId }),
      attempts:
        options?.retry?.maxAttempts || definition?.retry?.maxAttempts || DEFAULT_REDIS_ATTEMPTS,
      backoff: getRedisBackoff(definition)
    }

    if (options?.activeKey) {
      // BullMQ simple mode releases this key on completion or final failure.
      jobOptions.deduplication = { id: buildRedisJobId(taskIdentifier, options.activeKey)! }
    }
    if (options?.delay !== undefined) {
      jobOptions.delay = parseDelay(options.delay)
    }

    if (jobOptions.jobId) await forgetCanceledRun(jobOptions.jobId)
    const job = await mainTaskQueue.add(
      taskIdentifier,
      {
        payload,
        options: {
          concurrencyKey: options?.concurrencyKey,
          tags: options?.tags,
          queueName: definition?.queue?.name,
          concurrencyLimit: definition?.queue?.concurrencyLimit,
          maxDuration: definition?.maxDuration
        }
      },
      jobOptions
    )

    if (!job.id) throw new Error(`Redis did not return a job ID for task: ${taskIdentifier}`)
    const rawJobId = String(job.id)
    const taggedUserIds = extractUserIdsFromTags(options?.tags)
    if (taggedUserIds.length > 0) {
      const now = Date.now()
      await Promise.all(
        taggedUserIds.map((userId) =>
          recordUserRedisRun(userId, rawJobId, taskIdentifier, now).catch((err) =>
            console.warn(
              `[TaskDispatcher] Failed to index Redis run ${rawJobId} for user ${userId}:`,
              err
            )
          )
        )
      )
    }
    return { id: formatTaskRunId('redis', rawJobId) }
  }

  const rawId = randomUUID()
  const id = formatTaskRunId('inline', rawId)
  const startedAt = new Date().toISOString()

  if (!hasTaskHandler(taskIdentifier)) {
    console.warn(`[TaskDispatcher] No inline task handler registered for: ${taskIdentifier}`)
    inlineRuns.set(id, {
      id,
      taskIdentifier,
      status: 'COMPLETED',
      startedAt,
      finishedAt: startedAt,
      tags: options?.tags || []
    })
    return { id }
  }

  inlineRuns.set(id, {
    id,
    taskIdentifier,
    status: 'EXECUTING',
    startedAt,
    tags: options?.tags || []
  })

  try {
    const output = await withTaskSlot(driver, taskIdentifier, () =>
      executeRegisteredTask(taskIdentifier, payload)
    )
    inlineRuns.set(id, {
      id,
      taskIdentifier,
      status: 'COMPLETED',
      startedAt,
      finishedAt: new Date().toISOString(),
      output,
      tags: options?.tags || []
    })
    return { id }
  } catch (error) {
    inlineRuns.set(id, {
      id,
      taskIdentifier,
      status: 'FAILED',
      startedAt,
      finishedAt: new Date().toISOString(),
      error: { message: error instanceof Error ? error.message : String(error) },
      tags: options?.tags || []
    })
    throw error
  }
}

export async function dispatchTaskAndWait<T = unknown>(
  taskIdentifier: string,
  payload: any,
  options?: TaskDispatchOptions
): Promise<{ ok: true; output: T } | { ok: false; error: unknown }> {
  const driver = getTaskDriver()

  if (driver === 'trigger') {
    const result = await tasks.triggerAndWait(
      taskIdentifier,
      payload,
      toTriggerOptions(options) as any
    )
    return result.ok ? { ok: true, output: result.output as T } : { ok: false, error: result.error }
  }

  const definition = getTaskDefinition(taskIdentifier)
  if (
    !definition ||
    ((driver === 'inline' || getCurrentTaskExecution()) && !hasTaskHandler(taskIdentifier))
  ) {
    return {
      ok: false,
      error: new Error(`Task is not available with the ${driver} driver: ${taskIdentifier}`)
    }
  }

  // A Redis worker waiting on another job in the same queue can deadlock when
  // all worker slots are occupied by parents. Execute awaited child tasks in
  // the current worker context, while preserving the child's retry policy.
  if (driver === 'inline' || getCurrentTaskExecution()) {
    const maxAttempts = Math.max(
      1,
      options?.retry?.maxAttempts || definition?.retry?.maxAttempts || DEFAULT_REDIS_ATTEMPTS
    )
    const parentExecution = getCurrentTaskExecution()
    let attemptPayload = payload
    for (let attemptNumber = 1; attemptNumber <= maxAttempts; attemptNumber++) {
      let attemptSignal: AbortSignal | undefined
      try {
        const output = await withTaskSlot(
          driver,
          taskIdentifier,
          () =>
            runWithDeadline(
              taskIdentifier,
              definition?.maxDuration ?? 0,
              (signal) => {
                attemptSignal = signal
                return executeRegisteredTask(taskIdentifier, attemptPayload, {
                  updateRetryPayload: async (next) => {
                    attemptPayload = next
                  },
                  runId: formatTaskRunId(driver, randomUUID()),
                  signal,
                  attemptNumber,
                  maxAttempts
                })
              },
              parentExecution?.signal
            ),
          { signal: parentExecution?.signal }
        )
        return { ok: true, output: output as T }
      } catch (error) {
        if (
          attemptNumber === maxAttempts ||
          // Out of time, its own or the parent's. Most tasks save their work even then, and another
          // attempt would do all of it again while the parent keeps its slot.
          parentExecution?.signal?.aborted ||
          attemptSignal?.aborted ||
          isAbortTaskError(error)
        ) {
          return { ok: false, error }
        }
        const factor = definition?.retry?.factor || 2
        const minimum = definition?.retry?.minTimeoutInMs || DEFAULT_REDIS_BACKOFF_MS
        const maximum = definition?.retry?.maxTimeoutInMs || 60_000
        let delay = Math.min(maximum, minimum * factor ** (attemptNumber - 1))
        if (definition?.retry?.randomize) delay *= 0.5 + Math.random()
        await new Promise((resolve) => setTimeout(resolve, delay))
      }
    }
  }

  const handle = await dispatchTask(taskIdentifier, payload, options)
  const timeoutAt = Date.now() + 60 * 60 * 1000
  while (Date.now() < timeoutAt) {
    const run = await getTaskRun(handle.id)
    if (!run) return { ok: false, error: new Error(`Task run disappeared: ${handle.id}`) }
    if (run.status === 'COMPLETED') return { ok: true, output: run.output as T }
    if (['FAILED', 'CANCELED', 'TIMED_OUT', 'CRASHED'].includes(run.status)) {
      return { ok: false, error: run.error || new Error(`Task ended with ${run.status}`) }
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  return { ok: false, error: new Error(`Timed out waiting for task: ${taskIdentifier}`) }
}

export async function getTaskRun(runId: string): Promise<TaskRunRecord | null> {
  const { driver, rawId } = parseTaskRunId(runId)

  if (driver === 'redis') {
    const job = await mainTaskQueue.getJob(rawId)
    return job ? redisJobToRun(job) : null
  }

  if (driver === 'inline') {
    return inlineRuns.get(formatTaskRunId('inline', rawId)) || null
  }

  try {
    const run = await runs.retrieve(rawId)
    return {
      id: run.id,
      taskIdentifier: run.taskIdentifier,
      status: run.status,
      startedAt: new Date(run.startedAt || run.createdAt).toISOString(),
      ...(run.finishedAt ? { finishedAt: new Date(run.finishedAt).toISOString() } : {}),
      ...(run.output !== undefined ? { output: run.output } : {}),
      ...(run.error ? { error: run.error } : {}),
      isTest: run.isTest,
      tags: Array.isArray(run.tags) ? run.tags : []
    }
  } catch (error: any) {
    if (error?.status === 404 || error?.message?.toLowerCase().includes('not found')) return null
    throw error
  }
}

async function listRedisRunsLegacyScan(
  userId: string,
  limit: number,
  scanLimit: number
): Promise<{ jobs: Job[]; runs: TaskRunRecord[] }> {
  const states = ['active', 'waiting', 'delayed', 'completed', 'failed'] as const
  const jobsByState = await Promise.all(
    states.map((state) => mainTaskQueue.getJobs([state], 0, scanLimit - 1, false))
  )
  const uniqueJobs = Array.from(
    new Map(
      jobsByState.flat().map((job) => [`${job.queueName}:${String(job.id)}`, job] as const)
    ).values()
  )
  const ownedJobs = uniqueJobs.filter((job) => redisJobTags(job).includes(`user:${userId}`))
  const redisRuns = await Promise.all(ownedJobs.map(redisJobToRun))
  return {
    jobs: ownedJobs,
    runs: mergeTaskRuns(redisRuns, [], limit)
  }
}

async function readIndexedUserRuns(
  indexClient: UserRunIndexRedis,
  userId: string,
  limit: number
): Promise<TaskRunRecord[]> {
  const indexKey = userRunsIndexKey(userId)
  const fetchCount = Math.min(Math.max(limit * 2, 40), USER_RUN_INDEX_MAX_SIZE)
  const indexedIds = await indexClient.zrevrange(indexKey, 0, fetchCount - 1)
  if (indexedIds.length === 0) return []

  const fetchedJobs = await Promise.all(
    indexedIds.map(async (id) => ({ id, job: await mainTaskQueue.getJob(id) }))
  )

  const staleIds: string[] = []
  const ownedJobs: Job[] = []
  for (const { id, job } of fetchedJobs) {
    if (!job) {
      staleIds.push(id)
      continue
    }
    // Always verify ownership so runs can never leak across users.
    if (!redisJobTags(job).includes(`user:${userId}`)) {
      staleIds.push(id)
      continue
    }
    ownedJobs.push(job)
  }

  if (staleIds.length > 0) {
    await indexClient.zrem(indexKey, ...staleIds).catch(() => {})
  }

  return Promise.all(ownedJobs.map(redisJobToRun))
}

/** Newest first. A run still going on is kept before a finished one, however long ago it started. */
function mergeTaskRuns(primary: TaskRunRecord[], secondary: TaskRunRecord[], limit: number) {
  const byId = new Map<string, TaskRunRecord>()
  for (const run of primary) byId.set(run.id, run)
  for (const run of secondary) {
    if (!byId.has(run.id)) byId.set(run.id, run)
  }
  const isActive = (run: TaskRunRecord) => Number(ACTIVE_RUN_STATUSES.has(run.status))
  const newestFirst = (a: TaskRunRecord, b: TaskRunRecord) =>
    new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()
  return Array.from(byId.values())
    .sort((a, b) => isActive(b) - isActive(a) || newestFirst(a, b))
    .slice(0, limit)
    .sort(newestFirst)
}

export async function listTaskRunsForUser(userId: string, limit = 20): Promise<TaskRunRecord[]> {
  const driver = getTaskDriver()
  if (driver === 'redis') {
    const scanLimit = Math.max(limit * 10, 500)
    const indexClient = getUserRunIndexClient()
    if (!indexClient) {
      const { runs: legacyRuns } = await listRedisRunsLegacyScan(userId, limit, scanLimit)
      return legacyRuns
    }

    let warm: boolean
    let indexedRuns: TaskRunRecord[]
    try {
      const [isWarm, recentRuns, activeRuns] = await Promise.all([
        isUserRunIndexWarm(indexClient),
        readIndexedUserRuns(indexClient, userId, limit),
        readIndexedActiveRedisRuns(indexClient, userId)
      ])
      warm = isWarm
      indexedRuns = [...recentRuns, ...activeRuns]
    } catch {
      const { runs: legacyRuns } = await listRedisRunsLegacyScan(userId, limit, scanLimit)
      return legacyRuns
    }

    if (warm) return mergeTaskRuns(indexedRuns, [], limit)

    // While cw:user-runs-since is absent or younger than 24 h, keep scanning BullMQ so runs
    // queued by an older version or before a rollback are still visible alongside indexed runs.
    const { runs: scannedRuns } = await listRedisRunsLegacyScan(userId, scanLimit, scanLimit)
    return mergeTaskRuns(scannedRuns, indexedRuns, limit)
  }

  if (driver === 'inline') {
    return Array.from(inlineRuns.values())
      .filter((run) => run.tags.includes(`user:${userId}`))
      .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime())
      .slice(0, limit)
  }

  return listTriggerRunsForUser(userId, limit)
}

/**
 * Which of these tags belong to a run that still waits or works, however many runs the user has.
 * `listTaskRunsForUser` alone does not tell: it returns the newest ones only.
 */
export async function findActiveRunTags(userId: string, tags: string[]): Promise<Set<string>> {
  if (getTaskDriver() === 'trigger') {
    const found = await Promise.all(
      tags.map(async (tag) => {
        const response = await runs.list({ tag, limit: 10 })
        return response.data.some((run) => ACTIVE_RUN_STATUSES.has(run.status)) ? tag : null
      })
    )
    return new Set(found.filter((tag) => tag !== null))
  }

  // Large enough to cut off no run that the queue still holds.
  const userRuns = await listTaskRunsForUser(userId, 10_000)
  const active = new Set(
    userRuns.filter((run) => ACTIVE_RUN_STATUSES.has(run.status)).flatMap((run) => run.tags ?? [])
  )
  return new Set(tags.filter((tag) => active.has(tag)))
}

async function listTriggerRunsForUser(
  userId: string,
  limit: number,
  taskIdentifier?: string
): Promise<TaskRunRecord[]> {
  const response = await runs.list({
    tag: `user:${userId}`,
    limit,
    ...(taskIdentifier ? { taskIdentifier } : {})
  })

  return response.data.map((run) => ({
    id: run.id,
    taskIdentifier: run.taskIdentifier,
    status: run.status,
    startedAt: new Date(run.startedAt || run.createdAt).toISOString(),
    ...(run.finishedAt ? { finishedAt: new Date(run.finishedAt).toISOString() } : {}),
    isTest: run.isTest,
    tags: Array.isArray(run.tags) ? run.tags : []
  }))
}

async function listRecentTriggerRuns(limit: number): Promise<TaskRunRecord[]> {
  const response = await runs.list({ limit })
  return response.data.map((run) => ({
    id: run.id,
    taskIdentifier: run.taskIdentifier,
    status: run.status,
    startedAt: new Date(run.startedAt || run.createdAt).toISOString(),
    ...(run.finishedAt ? { finishedAt: new Date(run.finishedAt).toISOString() } : {}),
    isTest: run.isTest,
    tags: Array.isArray(run.tags) ? run.tags : []
  }))
}

/** Lists recent runs of the active driver. */
export async function listRecentTaskRuns(limit = 50): Promise<TaskRunRecord[]> {
  const driver = getTaskDriver()
  if (driver === 'trigger') return listRecentTriggerRuns(limit)

  const localRuns =
    driver === 'inline'
      ? Array.from(inlineRuns.values())
      : await Promise.all(
          (
            await mainTaskQueue.getJobs(
              ['active', 'waiting', 'delayed', 'completed', 'failed'],
              0,
              Math.max(limit * 2, 100) - 1,
              false
            )
          ).map(redisJobToRun)
        )

  return localRuns
    .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime())
    .slice(0, limit)
}

const canceledRunKey = (rawId: string) => `task-runs:canceled:${rawId}`

/** A cancelled job is removed. This tells it apart from one that ran and was cleared later. */
async function rememberCanceledRun(rawId: string, userIds: string[]) {
  try {
    await getRedisConnection().set(canceledRunKey(rawId), userIds.join(','), 'EX', 7 * 86_400)
  } catch (error) {
    console.warn(`Failed to remember the cancellation of run ${rawId}:`, error)
  }
}

/** A new run can take the ID of a cancelled one. */
async function forgetCanceledRun(rawId: string) {
  try {
    await getRedisConnection().del(canceledRunKey(rawId))
  } catch (error) {
    console.warn(`Failed to forget the cancellation of run ${rawId}:`, error)
  }
}

export async function wasTaskRunCanceled(runId: string, userId: string): Promise<boolean> {
  const { driver, rawId } = parseTaskRunId(runId)
  if (driver !== 'redis') return false
  const userIds = await getRedisConnection().get(canceledRunKey(rawId))
  return Boolean(userIds?.split(',').includes(userId))
}

export async function cancelTaskRun(
  runId: string
): Promise<{ canceled: boolean; reason?: string }> {
  const { driver, rawId } = parseTaskRunId(runId)
  if (driver === 'redis') {
    const job = await mainTaskQueue.getJob(rawId)
    if (!job) return { canceled: false, reason: 'NOT_FOUND' }
    const state = await job.getState()
    if (state === 'active') return { canceled: false, reason: 'ALREADY_RUNNING' }
    if (state === 'completed' || state === 'failed') {
      return { canceled: false, reason: 'ALREADY_FINISHED' }
    }
    await job.remove({ removeChildren: true })
    const taggedUserIds = extractUserIdsFromTags(redisJobTags(job))
    await rememberCanceledRun(rawId, taggedUserIds)
    if (taggedUserIds.length > 0) {
      await Promise.all(
        taggedUserIds.map((userId) =>
          removeUserRedisRunFromIndex(userId, rawId, job.name).catch(() => {})
        )
      )
    }
    return { canceled: true }
  }

  if (driver === 'inline') return { canceled: false, reason: 'ALREADY_FINISHED' }
  await runs.cancel(rawId)
  return { canceled: true }
}

export async function getTaskStatus(
  taskIdentifier: string,
  runId: string,
  userId?: string
): Promise<{ isRunning: boolean; status?: string; output?: unknown }> {
  try {
    const run = await getTaskRun(runId)
    if (
      !run ||
      run.taskIdentifier !== taskIdentifier ||
      (userId !== undefined && !run.tags.includes(`user:${userId}`))
    ) {
      return { isRunning: false, status: 'NOT_FOUND' }
    }
    return {
      isRunning: ACTIVE_RUN_STATUSES.has(run.status),
      status: run.status,
      ...(run.output !== undefined ? { output: run.output } : {})
    }
  } catch {
    return { isRunning: false, status: 'UNKNOWN' }
  }
}

async function scanActiveRedisRuns(
  taskIdentifier: string,
  userId: string
): Promise<TaskRunRecord[]> {
  // One call for all states: BullMQ reads them in one step, so a job that moves between two
  // states meanwhile is not missed.
  const jobs = await mainTaskQueue.getJobs(['active', 'waiting', 'delayed'], 0, 999, false)
  const candidates = jobs.filter(
    (job) => job?.name === taskIdentifier && redisJobTags(job).includes(`user:${userId}`)
  )
  return Promise.all(candidates.map(redisJobToRun))
}

async function readIndexedActiveRedisRuns(
  indexClient: UserRunIndexRedis,
  userId: string,
  taskIdentifier?: string
): Promise<TaskRunRecord[]> {
  const activeKey = userActiveRunsIndexKey(userId)
  const members = await indexClient.smembers(activeKey)
  const matchingMembers = taskIdentifier
    ? members.filter((m) => m.startsWith(activeRunMember(taskIdentifier, '')))
    : members
  if (matchingMembers.length === 0) return []

  const staleMembers: string[] = []
  const activeRuns: TaskRunRecord[] = []
  const checks = await Promise.all(
    matchingMembers.map(async (member) => {
      const [memberTask, memberJobId = ''] = member.split('\0')
      const candidate = await mainTaskQueue.getJob(memberJobId)
      if (
        !candidate ||
        candidate.name !== memberTask ||
        !redisJobTags(candidate).includes(`user:${userId}`)
      ) {
        return { member, run: null as TaskRunRecord | null }
      }
      const run = await redisJobToRun(candidate)
      return { member, run: ACTIVE_RUN_STATUSES.has(run.status) ? run : null }
    })
  )
  for (const check of checks) {
    if (check.run) activeRuns.push(check.run)
    else staleMembers.push(check.member)
  }
  if (staleMembers.length > 0) {
    await indexClient.srem(activeKey, ...staleMembers).catch(() => {})
  }
  return activeRuns
}

async function listActiveRedisRuns(
  taskIdentifier: string,
  userId: string,
  requestedId?: string
): Promise<TaskRunRecord[]> {
  // The list below is limited, and in a long queue the job in question may be beyond it.
  const jobId = buildRedisJobId(taskIdentifier, requestedId)
  const job = jobId && (await mainTaskQueue.getJob(jobId))
  if (job) {
    const run = await redisJobToRun(job)
    if (ACTIVE_RUN_STATUSES.has(run.status)) return [run]
  }

  const indexClient = getUserRunIndexClient()
  if (!indexClient) {
    return scanActiveRedisRuns(taskIdentifier, userId)
  }

  let warm: boolean
  let indexedRuns: TaskRunRecord[]
  try {
    ;[warm, indexedRuns] = await Promise.all([
      isUserRunIndexWarm(indexClient),
      readIndexedActiveRedisRuns(indexClient, userId, taskIdentifier)
    ])
  } catch {
    return scanActiveRedisRuns(taskIdentifier, userId)
  }

  if (warm) return indexedRuns

  const scannedRuns = await scanActiveRedisRuns(taskIdentifier, userId)
  const byId = new Map<string, TaskRunRecord>()
  for (const run of scannedRuns) byId.set(run.id, run)
  for (const run of indexedRuns) {
    if (!byId.has(run.id)) byId.set(run.id, run)
  }
  return Array.from(byId.values())
}

const TASK_RUNNING_CHECK_MAX_ATTEMPTS = 3
const TASK_RUNNING_CHECK_RETRY_DELAY_MS = 250

/**
 * Reports whether a task is currently running for a user, under the rules of listActiveTaskRuns.
 * With `day`, a run for another calendar day does not count. One that names no day does.
 */
export async function isTaskRunningForUser(
  taskIdentifier: string,
  userId: string,
  requestedId?: string,
  day?: Date
): Promise<boolean> {
  const runs = await listActiveTaskRuns(taskIdentifier, userId, requestedId)
  if (!day) return runs.length > 0
  const own = runDayTag(day)
  return runs.some(({ tags }) => tags.every((tag) => !tag.startsWith('day:') || tag === own))
}

/**
 * The runs of a task that are queued or running for a user.
 *
 * This backs sync/dispatch guards (see integration-sync-guard.ts), so a
 * transient Trigger.dev/Redis API error must never be reported as "not
 * running" here: a caller that saw none would treat it as safe to
 * dispatch and could enqueue a duplicate task during an API blip. We retry a
 * few times with a short backoff, and if we still can't get a confident
 * answer we throw so the caller fails closed (treats "couldn't determine"
 * as "don't dispatch") instead of silently proceeding.
 *
 * `requestedId`: the `id` its run was dispatched with, if known.
 */
export async function listActiveTaskRuns(
  taskIdentifier: string,
  userId: string,
  requestedId?: string
): Promise<TaskRunRecord[]> {
  let lastError: unknown
  for (let attempt = 1; attempt <= TASK_RUNNING_CHECK_MAX_ATTEMPTS; attempt++) {
    try {
      const driver = getTaskDriver()
      const runsForUser =
        driver === 'redis'
          ? await listActiveRedisRuns(taskIdentifier, userId, requestedId)
          : driver === 'trigger'
            ? await listTriggerRunsForUser(userId, 100, taskIdentifier)
            : await listTaskRunsForUser(userId, 100)
      return runsForUser.filter(
        (run) =>
          run.taskIdentifier === taskIdentifier &&
          ACTIVE_RUN_STATUSES.has(run.status) &&
          (!run.id.startsWith('run_') || isRunFresh(run))
      )
    } catch (error) {
      lastError = error
      if (attempt < TASK_RUNNING_CHECK_MAX_ATTEMPTS) {
        console.warn(
          `[TaskDispatcher] run status check failed for "${taskIdentifier}" ` +
            `(attempt ${attempt}/${TASK_RUNNING_CHECK_MAX_ATTEMPTS}), retrying`,
          error
        )
        await new Promise((resolve) =>
          setTimeout(resolve, TASK_RUNNING_CHECK_RETRY_DELAY_MS * attempt)
        )
      }
    }
  }

  throw new Error(
    `Unable to determine run status for task "${taskIdentifier}" after ` +
      `${TASK_RUNNING_CHECK_MAX_ATTEMPTS} attempts: ` +
      `${lastError instanceof Error ? lastError.message : String(lastError)}`,
    { cause: lastError }
  )
}
