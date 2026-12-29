import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runs } from '@trigger.dev/sdk/v3'
import {
  cancelTaskRun,
  wasTaskRunCanceled,
  dispatchTask,
  dispatchTaskAndWait,
  findActiveRunTags,
  getTaskDriver,
  getTaskRun,
  getTaskStatus,
  isTaskRunningForUser,
  listActiveTaskRuns,
  listRecentTaskRuns,
  listTaskRunsForUser,
  parseTaskRunId,
  recordUserRedisRun,
  touchUserRunIndex,
  USER_RUNS_INDEX_WARMUP_MS,
  USER_RUNS_SINCE_KEY,
  USER_RUNS_SINCE_TTL_SEC
} from '../../../../server/utils/task-dispatcher'
import { getRedisConnection, mainTaskQueue } from '../../../../server/utils/queue'
import {
  executeRegisteredTask,
  getCurrentTaskExecution,
  hasTaskHandler
} from '../../../../server/utils/task-registry'
import * as triggerCheck from '../../../../server/utils/trigger-check'

vi.mock('@trigger.dev/sdk/v3', () => ({
  runs: {
    retrieve: vi.fn(),
    list: vi.fn(),
    cancel: vi.fn()
  },
  tasks: { triggerAndWait: vi.fn() }
}))

vi.mock('../../../../server/utils/queue', () => ({
  getRedisConnection: vi.fn(),
  mainTaskQueue: {
    add: vi.fn(),
    getJob: vi.fn(),
    getJobs: vi.fn()
  }
}))

vi.mock('../../../../server/utils/task-registry', () => ({
  executeRegisteredTask: vi.fn(),
  getCurrentTaskExecution: vi.fn(),
  hasTaskHandler: vi.fn()
}))

vi.mock('../../../../server/utils/trigger-check', () => ({
  safeTriggerTask: vi.fn(),
  isRunFresh: vi.fn().mockReturnValue(true)
}))

function redisJob(overrides: Record<string, unknown> = {}) {
  return {
    id: 'redis_job_888',
    name: 'ingest-strava',
    data: { options: { tags: ['user:u1'] } },
    timestamp: Date.now(),
    processedOn: Date.now(),
    finishedOn: undefined,
    returnvalue: undefined,
    failedReason: undefined,
    getState: vi.fn().mockResolvedValue('active'),
    remove: vi.fn(),
    queueName: 'mainTaskQueue',
    ...overrides
  }
}

describe('Task Dispatcher Framework', () => {
  const originalEnv = { ...process.env }

  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(hasTaskHandler).mockImplementation((taskId) => taskId !== 'trigger-only-task')
    vi.mocked(triggerCheck.isRunFresh).mockReturnValue(true)
    process.env = { ...originalEnv }
  })

  afterEach(() => {
    process.env = originalEnv
  })

  describe('getTaskDriver() resolution', () => {
    it('returns explicit TASK_QUEUE_DRIVER env setting if specified', () => {
      process.env.TASK_QUEUE_DRIVER = 'redis'
      expect(getTaskDriver()).toBe('redis')

      process.env.TASK_QUEUE_DRIVER = 'trigger'
      expect(getTaskDriver()).toBe('trigger')

      process.env.TASK_QUEUE_DRIVER = 'inline'
      expect(getTaskDriver()).toBe('inline')
    })

    it('defaults to trigger if TRIGGER_SECRET_KEY is present outside E2E', () => {
      delete process.env.TASK_QUEUE_DRIVER
      delete process.env.E2E_MODE
      process.env.TRIGGER_SECRET_KEY = 'tr_prod_secret_123'
      expect(getTaskDriver()).toBe('trigger')
    })

    it('defaults to redis if TRIGGER_SECRET_KEY is absent', () => {
      delete process.env.TASK_QUEUE_DRIVER
      delete process.env.TRIGGER_SECRET_KEY
      expect(getTaskDriver()).toBe('redis')
    })

    it('recognizes legacy Trigger IDs after changing the configured driver', () => {
      process.env.TASK_QUEUE_DRIVER = 'redis'
      expect(parseTaskRunId('run_123')).toEqual({ driver: 'trigger', rawId: 'run_123' })
    })
  })

  describe('dispatchTask() execution', () => {
    it('gives Trigger.dev a numeric delay as the moment to run', async () => {
      process.env.TASK_QUEUE_DRIVER = 'trigger'
      vi.mocked(triggerCheck.safeTriggerTask).mockResolvedValueOnce({ id: 'run_delayed' })
      const before = Date.now()

      await dispatchTask('ingest-withings', {}, { delay: 600_000 })

      const { delay } = vi.mocked(triggerCheck.safeTriggerTask).mock.lastCall![2]
      expect(delay).toBeInstanceOf(Date)
      expect((delay as Date).getTime()).toBeGreaterThanOrEqual(before + 600_000)
    })

    it('dispatches to Trigger.dev without manufacturing empty options', async () => {
      process.env.TASK_QUEUE_DRIVER = 'trigger'
      vi.mocked(triggerCheck.safeTriggerTask).mockResolvedValueOnce({ id: 'run_trigger_999' })

      const result = await dispatchTask('analyze-workout', { workoutId: 'w123' })

      expect(triggerCheck.safeTriggerTask).toHaveBeenCalledWith(
        'analyze-workout',
        { workoutId: 'w123' },
        undefined
      )
      expect(result).toEqual({ id: 'run_trigger_999' })
    })

    it('uses a range-specific BullMQ key released on completion or failure', async () => {
      process.env.TASK_QUEUE_DRIVER = 'redis'
      vi.mocked(mainTaskQueue.add).mockResolvedValue({ id: 'job' } as any)
      for (const days of [7, 30, 30])
        await dispatchTask('ingest-all', {}, { activeKey: 'sync-u-' + days })
      const keys = vi.mocked(mainTaskQueue.add).mock.calls.map((call) => call[2]!.deduplication)
      expect(keys[0]).toEqual({ id: expect.any(String) })
      expect(keys[1]).not.toEqual(keys[0])
      expect(keys[2]).toEqual(keys[1])
    })
    it('postpones the pending run of a debounced task', async () => {
      const options = { debounce: { key: 'u1', delaySec: 120 } }
      process.env.TASK_QUEUE_DRIVER = 'redis'
      vi.mocked(mainTaskQueue.add).mockResolvedValue({ id: 'job' } as any)

      await dispatchTask('recalculate-training-load', { userId: 'u1' }, options)

      const jobOptions = vi.mocked(mainTaskQueue.add).mock.lastCall![2]!
      expect(jobOptions).toMatchObject({
        delay: 120_000,
        deduplication: {
          id: expect.stringContaining('recalculate-training-load-'),
          ttl: 119_000,
          extend: true,
          replace: true
        }
      })
      expect(jobOptions.jobId).toBeUndefined()

      process.env.TASK_QUEUE_DRIVER = 'trigger'
      await dispatchTask('recalculate-training-load', { userId: 'u1' }, options)

      expect(triggerCheck.safeTriggerTask).toHaveBeenCalledWith(
        'recalculate-training-load',
        { userId: 'u1' },
        { debounce: { key: 'u1', delay: '120s' } }
      )
    })

    it('dispatches to BullMQ with retry/backoff metadata and a prefixed run ID', async () => {
      process.env.TASK_QUEUE_DRIVER = 'redis'
      vi.mocked(mainTaskQueue.add).mockResolvedValueOnce({ id: 'redis_job_888' } as any)

      const result = await dispatchTask(
        'ingest-strava',
        { userId: 'u1' },
        {
          concurrencyKey: 'u1',
          delay: 5000,
          retry: { maxAttempts: 3 }
        }
      )

      expect(mainTaskQueue.add).toHaveBeenCalledWith(
        'ingest-strava',
        {
          payload: { userId: 'u1' },
          options: {
            concurrencyKey: 'u1',
            tags: undefined,
            queueName: 'user-ingestion',
            concurrencyLimit: 5,
            maxDuration: 1800
          }
        },
        {
          jobId: undefined,
          delay: 5000,
          attempts: 3,
          backoff: { type: 'exponential', delay: 1000 }
        }
      )
      expect(result).toEqual({ id: 'redis:redis_job_888' })
    })

    it('rejects tasks that the Redis worker has not registered', async () => {
      process.env.TASK_QUEUE_DRIVER = 'redis'

      await expect(dispatchTask('trigger-only-task', {})).rejects.toThrow(
        'Task is not available with the Redis driver: trigger-only-task'
      )
      expect(mainTaskQueue.add).not.toHaveBeenCalled()
    })

    it('executes the registered handler inline and retains its result', async () => {
      process.env.TASK_QUEUE_DRIVER = 'inline'
      vi.mocked(executeRegisteredTask).mockResolvedValueOnce({ success: true })

      const result = await dispatchTask('hello-world', {})

      expect(executeRegisteredTask).toHaveBeenCalledWith('hello-world', {})
      expect(result.id).toMatch(/^inline:/)
      await expect(getTaskStatus('hello-world', result.id)).resolves.toEqual({
        isRunning: false,
        status: 'COMPLETED',
        output: { success: true }
      })
    })
  })

  describe('getTaskStatus() tracking', () => {
    it('checks Trigger run status and task identity', async () => {
      vi.mocked(runs.retrieve).mockResolvedValueOnce({
        id: 'run_123',
        taskIdentifier: 'analyze-workout',
        status: 'EXECUTING',
        createdAt: new Date(),
        tags: ['user:u1']
      } as any)

      const status = await getTaskStatus('analyze-workout', 'run_123', 'u1')

      expect(runs.retrieve).toHaveBeenCalledWith('run_123')
      expect(status).toEqual({ isRunning: true, status: 'EXECUTING' })
    })

    it('normalizes BullMQ job state and verifies ownership', async () => {
      process.env.TASK_QUEUE_DRIVER = 'redis'
      vi.mocked(mainTaskQueue.getJob).mockResolvedValue(redisJob() as any)

      await expect(getTaskStatus('ingest-strava', 'redis:redis_job_888', 'u1')).resolves.toEqual({
        isRunning: true,
        status: 'EXECUTING'
      })
      await expect(getTaskStatus('ingest-strava', 'redis:redis_job_888', 'u2')).resolves.toEqual({
        isRunning: false,
        status: 'NOT_FOUND'
      })
    })
  })

  describe('isTaskRunningForUser() resilience', () => {
    it('retries a transient run-status error and returns the confirmed result', async () => {
      process.env.TASK_QUEUE_DRIVER = 'trigger'
      vi.mocked(runs.list)
        .mockRejectedValueOnce(new Error('ECONNRESET'))
        .mockResolvedValueOnce({
          data: [
            {
              id: 'run_1',
              taskIdentifier: 'ingest-strava',
              status: 'EXECUTING',
              createdAt: new Date(),
              tags: ['user:u1']
            }
          ]
        } as any)

      await expect(isTaskRunningForUser('ingest-strava', 'u1')).resolves.toBe(true)
      expect(runs.list).toHaveBeenCalledTimes(2)
    })

    it('fails closed by throwing once every retry attempt errors, instead of reporting "not running"', async () => {
      process.env.TASK_QUEUE_DRIVER = 'trigger'
      vi.mocked(runs.list).mockRejectedValue(new Error('Request contains an invalid argument.'))

      await expect(isTaskRunningForUser('ingest-strava', 'u1')).rejects.toThrow(
        /Unable to determine run status/
      )
      expect(runs.list).toHaveBeenCalledTimes(3)
    })

    it.each([
      [['user:u1', 'day:2026-03-14'], false],
      [['user:u1', 'day:2026-03-15'], true],
      [['user:u1'], true]
    ])('counts a run tagged %j as one of 15 March: %s', async (tags, expected) => {
      process.env.TASK_QUEUE_DRIVER = 'trigger'
      vi.mocked(runs.list).mockResolvedValueOnce({
        data: [
          {
            id: 'run_1',
            taskIdentifier: 'generate-daily-checkin',
            status: 'EXECUTING',
            createdAt: new Date(),
            tags
          }
        ]
      } as any)

      const day = new Date('2026-03-15T00:00:00Z')
      await expect(
        isTaskRunningForUser('generate-daily-checkin', 'u1', undefined, day)
      ).resolves.toBe(expected)
    })

    it('resolves false once the API confirms cleanly that nothing is running', async () => {
      process.env.TASK_QUEUE_DRIVER = 'trigger'
      vi.mocked(runs.list).mockResolvedValueOnce({ data: [] } as any)

      await expect(isTaskRunningForUser('ingest-strava', 'u1')).resolves.toBe(false)
      expect(runs.list).toHaveBeenCalledTimes(1)
    })

    it('asks Trigger.dev only for runs of this athlete and task', async () => {
      process.env.TASK_QUEUE_DRIVER = 'trigger'
      vi.mocked(runs.list).mockResolvedValueOnce({
        data: [
          {
            id: 'run_1',
            taskIdentifier: 'ingest-strava',
            status: 'DEQUEUED',
            createdAt: new Date(),
            tags: ['user:u1']
          }
        ]
      } as any)

      await expect(isTaskRunningForUser('ingest-strava', 'u1')).resolves.toBe(true)
      expect(runs.list).toHaveBeenCalledWith({
        tag: 'user:u1',
        taskIdentifier: 'ingest-strava',
        limit: 100
      })
    })

    it('finds the job of a known request beyond the read part of a long Redis queue', async () => {
      process.env.TASK_QUEUE_DRIVER = 'redis'
      vi.mocked(mainTaskQueue.add).mockResolvedValue({ id: 'job' } as any)
      await dispatchTask('ingest-strava', {}, { id: 'request-1' })
      const { jobId } = vi.mocked(mainTaskQueue.add).mock.lastCall![2] as { jobId: string }
      const queued = redisJob({ getState: vi.fn().mockResolvedValue('waiting') })
      vi.mocked(mainTaskQueue.getJob).mockImplementation(
        async (id) => (id === jobId ? queued : undefined) as any
      )
      vi.mocked(mainTaskQueue.getJobs).mockResolvedValue([])

      await expect(isTaskRunningForUser('ingest-strava', 'u1', 'request-1')).resolves.toBe(true)
      await expect(isTaskRunningForUser('ingest-strava', 'u1', 'request-2')).resolves.toBe(false)
    })

    it('counts waiting for a worker slot as queued and keeps postponed imports delayed', async () => {
      process.env.TASK_QUEUE_DRIVER = 'redis'
      const delayed = { getState: vi.fn().mockResolvedValue('delayed'), attemptsMade: 0 }
      const jobs = [
        redisJob({ ...delayed, id: 'slot', delay: 5000, processedOn: Date.now() }),
        redisJob({ ...delayed, id: 'webhook', delay: 120000, processedOn: undefined }),
        redisJob({
          ...delayed,
          id: 'retry-slot',
          attemptsMade: 1,
          delay: 10000,
          data: { slotWaitAttempt: 1, options: { tags: ['user:u1'] } }
        }),
        redisJob({
          ...delayed,
          id: 'backoff',
          attemptsMade: 2,
          delay: 60000,
          data: { slotWaitAttempt: 1, options: { tags: ['user:u1'] } }
        })
      ]
      vi.mocked(mainTaskQueue.getJobs).mockResolvedValue(jobs as any)
      const active = await listActiveTaskRuns('ingest-strava', 'u1')
      expect(active.map((run) => run.status)).toEqual(['QUEUED', 'DELAYED', 'QUEUED', 'DELAYED'])
    })
    it('reads only unfinished Redis jobs, in one call, and only the state of matching ones', async () => {
      process.env.TASK_QUEUE_DRIVER = 'redis'
      const other = [
        redisJob({ data: { options: { tags: ['user:u2'] } }, getState: vi.fn() }),
        redisJob({ name: 'ingest-whoop', getState: vi.fn() })
      ]
      const own = redisJob({ getState: vi.fn().mockResolvedValue('delayed') })
      vi.mocked(mainTaskQueue.getJobs).mockResolvedValue([...other, own] as any)

      await expect(isTaskRunningForUser('ingest-strava', 'u1')).resolves.toBe(true)
      expect(mainTaskQueue.getJobs).toHaveBeenCalledTimes(1)
      expect(mainTaskQueue.getJobs).toHaveBeenCalledWith(
        ['active', 'waiting', 'delayed'],
        0,
        999,
        false
      )
      for (const job of other) expect(job.getState).not.toHaveBeenCalled()
    })

    it('reports a Redis job that finished meanwhile as not running', async () => {
      process.env.TASK_QUEUE_DRIVER = 'redis'
      const done = redisJob({ getState: vi.fn().mockResolvedValue('completed') })
      vi.mocked(mainTaskQueue.getJobs).mockResolvedValue([done] as any)

      await expect(isTaskRunningForUser('ingest-strava', 'u1')).resolves.toBe(false)
    })

    it('fails closed when Redis cannot be read', async () => {
      process.env.TASK_QUEUE_DRIVER = 'redis'
      vi.mocked(mainTaskQueue.getJobs).mockRejectedValue(new Error('ECONNRESET'))

      await expect(isTaskRunningForUser('ingest-strava', 'u1')).rejects.toThrow(
        /Unable to determine run status/
      )
    })
  })

  describe('Redis run management', () => {
    it('lists tagged jobs across BullMQ states and filters out other users', async () => {
      process.env.TASK_QUEUE_DRIVER = 'redis'
      process.env.TRIGGER_SECRET_KEY = 'tr_prod_secret_123'
      const ownedJob = redisJob()
      const foreignJob = redisJob({
        id: 'foreign-job',
        data: { options: { tags: ['user:u2'] } }
      })
      vi.mocked(mainTaskQueue.getJobs).mockImplementation(async (states: any) =>
        states.includes('active') ? ([ownedJob, foreignJob] as any) : []
      )

      const result = await listTaskRunsForUser('u1')

      expect(mainTaskQueue.getJobs).toHaveBeenCalledTimes(5)
      expect(result).toHaveLength(1)
      expect(result[0]).toMatchObject({
        id: 'redis:redis_job_888',
        taskIdentifier: 'ingest-strava',
        status: 'EXECUTING',
        tags: ['user:u1']
      })
      expect(runs.list).not.toHaveBeenCalled()
    })

    it('keeps running jobs in a short list when many others wait for a slot', async () => {
      process.env.TASK_QUEUE_DRIVER = 'redis'
      const now = Date.now()
      const running = redisJob({
        id: 'running',
        timestamp: now - 60_000,
        processedOn: now - 30_000
      })
      const deferred = [1, 2, 3].map((n) =>
        redisJob({
          id: `deferred-${n}`,
          timestamp: now - 60_000,
          processedOn: now - n,
          getState: vi.fn().mockResolvedValue('delayed')
        })
      )
      vi.mocked(mainTaskQueue.getJobs).mockImplementation(async (states: any) =>
        states.includes('active')
          ? ([running] as any)
          : states.includes('delayed')
            ? (deferred as any)
            : []
      )

      const result = await listTaskRunsForUser('u1', 2)

      expect(result).toHaveLength(2)
      expect(result[0]).toMatchObject({ id: 'redis:running', status: 'EXECUTING' })
      expect(result[1]!.startedAt).toBe(new Date(now - 60_000).toISOString())
    })

    it('returns the result of a job that finishes while its state is read', async () => {
      process.env.TASK_QUEUE_DRIVER = 'redis'
      const getState = vi.fn().mockResolvedValue('completed')
      vi.mocked(mainTaskQueue.getJob)
        .mockResolvedValueOnce(redisJob({ getState, returnvalue: null }) as any)
        .mockResolvedValueOnce(
          redisJob({ getState, finishedOn: Date.now(), returnvalue: { success: true } }) as any
        )

      await expect(getTaskRun('redis:redis_job_888')).resolves.toMatchObject({
        status: 'COMPLETED',
        output: { success: true },
        finishedAt: expect.any(String)
      })
    })

    it('lists recent Redis runs without asking Trigger.dev', async () => {
      process.env.TASK_QUEUE_DRIVER = 'redis'
      process.env.TRIGGER_SECRET_KEY = 'tr_prod_secret_123'
      vi.mocked(mainTaskQueue.getJobs).mockResolvedValue([redisJob()] as any)

      await expect(listRecentTaskRuns()).resolves.toMatchObject([{ id: 'redis:redis_job_888' }])
      expect(runs.list).not.toHaveBeenCalled()
    })

    it('cancels a queued Redis job but refuses an active one', async () => {
      process.env.TASK_QUEUE_DRIVER = 'redis'
      const queuedJob = redisJob({ getState: vi.fn().mockResolvedValue('waiting') })
      vi.mocked(mainTaskQueue.getJob).mockResolvedValueOnce(queuedJob as any)
      const stored = new Map<string, string>()
      vi.mocked(getRedisConnection).mockReturnValue({
        set: async (key: string, value: string) => stored.set(key, value),
        get: async (key: string) => stored.get(key) ?? null,
        pipeline: () => ({ zrem: vi.fn(), exec: vi.fn() }),
        zrem: vi.fn()
      } as any)

      await expect(cancelTaskRun('redis:redis_job_888')).resolves.toEqual({ canceled: true })
      expect(queuedJob.remove).toHaveBeenCalledWith({ removeChildren: true })
      // The job is gone, but its owner can still learn that it was cancelled.
      await expect(wasTaskRunCanceled('redis:redis_job_888', 'u1')).resolves.toBe(true)
      await expect(wasTaskRunCanceled('redis:redis_job_888', 'someone-else')).resolves.toBe(false)

      vi.mocked(mainTaskQueue.getJob).mockResolvedValueOnce(redisJob() as any)
      await expect(cancelTaskRun('redis:redis_job_888')).resolves.toEqual({
        canceled: false,
        reason: 'ALREADY_RUNNING'
      })
    })

    it('forgets a cancellation when a new run takes the same ID', async () => {
      process.env.TASK_QUEUE_DRIVER = 'redis'
      const stored = new Map<string, string>()
      vi.mocked(getRedisConnection).mockReturnValue({
        set: async (key: string, value: string) => stored.set(key, value),
        get: async (key: string) => stored.get(key) ?? null,
        del: async (key: string) => stored.delete(key),
        zrem: vi.fn(),
        srem: vi.fn()
      } as any)
      vi.mocked(mainTaskQueue.add).mockImplementation(
        async (_name: any, _data: any, options: any) => ({ id: options.jobId }) as any
      )
      const dispatch = () => dispatchTask('ingest-strava', {}, { idempotencyKey: 'block-1' })
      const { id } = await dispatch()
      vi.mocked(mainTaskQueue.getJob).mockResolvedValueOnce(
        redisJob({ getState: vi.fn().mockResolvedValue('waiting') }) as any
      )
      await cancelTaskRun(id)
      expect(await wasTaskRunCanceled(id, 'u1')).toBe(true)

      expect((await dispatch()).id).toBe(id)
      expect(await wasTaskRunCanceled(id, 'u1')).toBe(false)
    })
  })

  it('uses the remaining work for an awaited child retry', async () => {
    process.env.TASK_QUEUE_DRIVER = 'inline'
    vi.useFakeTimers()
    try {
      vi.mocked(executeRegisteredTask)
        .mockImplementationOnce(async (_id, _data, context) => {
          await context?.updateRetryPayload?.({ retryRanges: [2] })
          throw new Error('partial failure')
        })
        .mockResolvedValueOnce('done')
      const run = dispatchTaskAndWait('ingest-garmin', {}, { retry: { maxAttempts: 2 } })
      await vi.runAllTimersAsync()
      await expect(run).resolves.toEqual({ ok: true, output: 'done' })
      expect(vi.mocked(executeRegisteredTask).mock.calls[1]![1]).toEqual({ retryRanges: [2] })
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not retry an awaited child task once its parent is past the deadline', async () => {
    process.env.TASK_QUEUE_DRIVER = 'redis'
    const error = new Error('Too late')
    vi.mocked(getCurrentTaskExecution).mockReturnValue({
      taskId: 'parent',
      signal: AbortSignal.abort(error)
    })
    vi.mocked(executeRegisteredTask).mockRejectedValue(error)

    await expect(
      dispatchTaskAndWait('ingest-strava', {}, { retry: { maxAttempts: 3 } })
    ).resolves.toEqual({ ok: false, error })
    expect(executeRegisteredTask).toHaveBeenCalledTimes(1)
  })
})

describe('Aborted child tasks', () => {
  it('does not retry an awaited child task that aborted', async () => {
    vi.resetAllMocks()
    vi.stubEnv('TASK_QUEUE_DRIVER', 'inline')
    vi.mocked(hasTaskHandler).mockReturnValue(true)
    const error = Object.assign(new Error('nothing to do'), { name: 'AbortTaskRunError' })
    vi.mocked(executeRegisteredTask).mockRejectedValue(error)

    await expect(
      dispatchTaskAndWait('ingest-strava', {}, { retry: { maxAttempts: 3 } })
    ).resolves.toEqual({ ok: false, error })
    expect(executeRegisteredTask).toHaveBeenCalledTimes(1)
    vi.unstubAllEnvs()
  })

  it('gives an awaited child task its own time limit, without another attempt', async () => {
    vi.resetAllMocks()
    vi.useFakeTimers()
    vi.stubEnv('TASK_QUEUE_DRIVER', 'inline')
    vi.mocked(hasTaskHandler).mockReturnValue(true)
    vi.mocked(executeRegisteredTask).mockImplementation(
      (_id, _payload, context) =>
        new Promise((_resolve, reject) =>
          context!.signal!.addEventListener('abort', () => reject(context!.signal!.reason))
        )
    )

    const result = dispatchTaskAndWait('ingest-withings', {}, { retry: { maxAttempts: 3 } })
    await vi.advanceTimersByTimeAsync(2_800_000)
    await expect(result).resolves.toMatchObject({ ok: false, error: { name: 'TimeoutError' } })
    expect(executeRegisteredTask).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })
})

function createInMemoryRedisIndex() {
  const zsets = new Map<string, Map<string, number>>()
  const sets = new Map<string, Set<string>>()
  const strings = new Map<string, { value: string; expiresAt?: number }>()

  const getStringEntry = (key: string) => {
    const entry = strings.get(key)
    if (!entry) return undefined
    if (entry.expiresAt !== undefined && Date.now() >= entry.expiresAt) {
      strings.delete(key)
      return undefined
    }
    return entry
  }

  return {
    zsets,
    sets,
    strings,
    get: vi.fn(async (key: string) => getStringEntry(key)?.value ?? null),
    set: vi.fn(async (key: string, value: string, ...args: (string | number)[]) => {
      const hasNx = args.includes('NX')
      if (hasNx && getStringEntry(key)) return null
      const exIdx = args.indexOf('EX')
      const expiresAt =
        exIdx !== -1 && args[exIdx + 1] !== undefined
          ? Date.now() + Number(args[exIdx + 1]) * 1000
          : undefined
      strings.set(key, { value, expiresAt })
      return 'OK'
    }),
    zadd: vi.fn(async (key: string, ...args: (string | number)[]) => {
      let map = zsets.get(key)
      if (!map) {
        map = new Map()
        zsets.set(key, map)
      }
      for (let i = 0; i < args.length; i += 2) {
        map.set(String(args[i + 1]), Number(args[i]))
      }
      return args.length / 2
    }),
    zrevrange: vi.fn(async (key: string, start: number, stop: number) => {
      const map = zsets.get(key)
      if (!map) return []
      const sorted = Array.from(map.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([member]) => member)
      const end = stop < 0 ? sorted.length + stop + 1 : stop + 1
      return sorted.slice(start, end)
    }),
    zrem: vi.fn(async (key: string, ...members: string[]) => {
      const map = zsets.get(key)
      if (!map) return 0
      let removed = 0
      for (const m of members) {
        if (map.delete(m)) removed++
      }
      return removed
    }),
    zremrangebyrank: vi.fn(async (key: string, start: number, stop: number) => {
      const map = zsets.get(key)
      if (!map) return 0
      const sorted = Array.from(map.entries()).sort((a, b) => a[1] - b[1])
      const s = start < 0 ? Math.max(0, sorted.length + start) : start
      const e = stop < 0 ? sorted.length + stop : stop
      if (s > e || s >= sorted.length) return 0
      let removed = 0
      for (let i = s; i <= Math.min(e, sorted.length - 1); i++) {
        map.delete(sorted[i]![0])
        removed++
      }
      return removed
    }),
    expire: vi.fn(async (key: string, seconds: number) => {
      const entry = getStringEntry(key)
      if (entry) {
        entry.expiresAt = Date.now() + seconds * 1000
      }
      return 1
    }),
    sadd: vi.fn(async (key: string, ...members: string[]) => {
      let set = sets.get(key)
      if (!set) {
        set = new Set()
        sets.set(key, set)
      }
      let added = 0
      for (const m of members) {
        if (!set.has(m)) {
          set.add(m)
          added++
        }
      }
      return added
    }),
    srem: vi.fn(async (key: string, ...members: string[]) => {
      const set = sets.get(key)
      if (!set) return 0
      let removed = 0
      for (const m of members) {
        if (set.delete(m)) removed++
      }
      return removed
    }),
    smembers: vi.fn(async (key: string) => Array.from(sets.get(key) ?? []))
  }
}

describe('Redis per-user run index (Finding 1)', () => {
  const originalEnv = { ...process.env }

  beforeEach(() => {
    vi.resetAllMocks()
    process.env = { ...originalEnv, TASK_QUEUE_DRIVER: 'redis' }
    vi.mocked(hasTaskHandler).mockReturnValue(true)
  })

  afterEach(() => {
    vi.useRealTimers()
    process.env = originalEnv
  })

  it('uses getRedisConnection(), indexes runs per user, trims the index, and reads index alone after 24 h warmup', async () => {
    vi.useFakeTimers({ now: new Date('2026-06-01T00:00:00Z') })
    const fakeRedis = createInMemoryRedisIndex()
    vi.mocked(getRedisConnection).mockReturnValue(fakeRedis as any)

    const storedJobs = new Map<string, ReturnType<typeof redisJob>>()
    vi.mocked(mainTaskQueue.add).mockImplementation(async (name, data: any) => {
      const id = `job-${storedJobs.size + 1}`
      const job = redisJob({
        id,
        name,
        data,
        timestamp: Date.now() + storedJobs.size * 1000,
        processedOn: Date.now() + storedJobs.size * 1000
      })
      storedJobs.set(id, job)
      return job as any
    })
    vi.mocked(mainTaskQueue.getJob).mockImplementation(async (id) => storedJobs.get(id) as any)

    // The worker heartbeat sets cw:user-runs-since with NX and a short lifetime.
    await touchUserRunIndex()
    await dispatchTask('ingest-strava', { userId: 'u1' }, { tags: ['user:u1'] })
    expect(fakeRedis.set).toHaveBeenCalledWith(
      USER_RUNS_SINCE_KEY,
      String(Date.now()),
      'EX',
      USER_RUNS_SINCE_TTL_SEC,
      'NX'
    )

    // Later heartbeats renew the expiry without overwriting the original start time.
    for (let minutes = 5; minutes <= 24 * 60; minutes += 5) {
      vi.advanceTimersByTime(5 * 60 * 1000)
      await touchUserRunIndex()
      if (minutes === 60) {
        await dispatchTask('ingest-whoop', { userId: 'u2' }, { tags: ['user:u2'] })
      }
    }
    expect(fakeRedis.expire).toHaveBeenCalledWith(USER_RUNS_SINCE_KEY, USER_RUNS_SINCE_TTL_SEC)
    await dispatchTask('analyze-workout', { userId: 'u1' }, { tags: ['user:u1'] })

    vi.mocked(mainTaskQueue.getJobs).mockClear()
    const u1Runs = await listTaskRunsForUser('u1', 10)
    expect(mainTaskQueue.getJobs).not.toHaveBeenCalled()
    expect(u1Runs.map((r) => r.taskIdentifier)).toEqual(['analyze-workout', 'ingest-strava'])
    expect(fakeRedis.zremrangebyrank).toHaveBeenCalledWith('cw:user-runs:u1', 0, -201)

    const u2Runs = await listTaskRunsForUser('u2', 10)
    expect(mainTaskQueue.getJobs).not.toHaveBeenCalled()
    expect(u2Runs.map((r) => r.taskIdentifier)).toEqual(['ingest-whoop'])
  })

  it('lists a run that is still going on behind many finished ones', async () => {
    const fakeRedis = createInMemoryRedisIndex()
    vi.mocked(getRedisConnection).mockReturnValue(fakeRedis as any)
    await fakeRedis.set(USER_RUNS_SINCE_KEY, String(Date.now() - USER_RUNS_INDEX_WARMUP_MS - 1000))
    const now = Date.now()
    const jobs = new Map<string, any>()
    const addRun = async (id: string, timestamp: number, state: string) => {
      const data = { options: { tags: ['user:u1'] } }
      const getState = vi.fn().mockResolvedValue(state)
      jobs.set(id, redisJob({ id, timestamp, processedOn: timestamp, data, getState }))
      await recordUserRedisRun('u1', id, 'ingest-strava', timestamp, {
        markActive: state === 'active'
      })
    }
    await addRun('long', now - 3 * 60 * 60 * 1000, 'active')
    for (let i = 0; i < 60; i++) await addRun(`done-${i}`, now - i * 1000, 'completed')
    vi.mocked(mainTaskQueue.getJob).mockImplementation(async (id) => jobs.get(String(id)))

    const listed = await listTaskRunsForUser('u1', 20)
    expect(listed).toHaveLength(20)
    expect(listed.at(-1)).toMatchObject({ id: 'redis:long', status: 'EXECUTING' })
  })

  it('finds the tag of a queued run behind 200 newer ones that are still going on', async () => {
    const fakeRedis = createInMemoryRedisIndex()
    vi.mocked(getRedisConnection).mockReturnValue(fakeRedis as any)
    await fakeRedis.set(USER_RUNS_SINCE_KEY, String(Date.now() - USER_RUNS_INDEX_WARMUP_MS - 1000))
    const now = Date.now()
    const jobs = new Map<string, any>()
    const addRun = async (id: string, timestamp: number, tags: string[]) => {
      const data = { options: { tags: ['user:u1', ...tags] } }
      const getState = vi.fn().mockResolvedValue('waiting')
      const name = 'generate-report'
      jobs.set(id, redisJob({ id, name, timestamp, processedOn: undefined, data, getState }))
      await recordUserRedisRun('u1', id, 'generate-report', timestamp)
    }
    await addRun('report', now - 2 * 60 * 60 * 1000, ['report:old'])
    for (let i = 0; i < 201; i++) await addRun(`sync-${i}`, now - i * 1000, [])
    vi.mocked(mainTaskQueue.getJob).mockImplementation(async (id) => jobs.get(String(id)))

    await expect(findActiveRunTags('u1', ['report:old', 'report:gone'])).resolves.toEqual(
      new Set(['report:old'])
    )
  })

  it('never leaks another user run even if a foreign job id is in the index', async () => {
    const fakeRedis = createInMemoryRedisIndex()
    vi.mocked(getRedisConnection).mockReturnValue(fakeRedis as any)
    await fakeRedis.set(USER_RUNS_SINCE_KEY, String(Date.now() - USER_RUNS_INDEX_WARMUP_MS - 1000))
    await fakeRedis.zadd('cw:user-runs:u1', Date.now(), 'foreign-job')

    vi.mocked(mainTaskQueue.getJob).mockResolvedValueOnce(
      redisJob({ id: 'foreign-job', data: { options: { tags: ['user:u2'] } } }) as any
    )

    const runsForU1 = await listTaskRunsForUser('u1')
    expect(runsForU1).toEqual([])
    expect(fakeRedis.zrem).toHaveBeenCalledWith('cw:user-runs:u1', 'foreign-job')
  })

  it('lets cw:user-runs-since expire without the heartbeat, also when jobs are queued', async () => {
    vi.useFakeTimers({ now: new Date('2026-06-01T00:00:00Z') })
    const fakeRedis = createInMemoryRedisIndex()
    vi.mocked(getRedisConnection).mockReturnValue(fakeRedis as any)

    await touchUserRunIndex()
    for (let minutes = 0; minutes < 15; minutes += 5) {
      vi.advanceTimersByTime(5 * 60 * 1000)
      await recordUserRedisRun('u1', `job-${minutes}`, 'ingest-strava')
    }

    expect(await fakeRedis.get(USER_RUNS_SINCE_KEY)).toBeNull()
  })

  it('keeps cw:user-runs-since warm across idle windows when refreshed by touchUserRunIndex', async () => {
    vi.useFakeTimers({ now: new Date('2026-06-01T00:00:00Z') })
    const fakeRedis = createInMemoryRedisIndex()
    vi.mocked(getRedisConnection).mockReturnValue(fakeRedis as any)

    await touchUserRunIndex()
    const startedAt = await fakeRedis.get(USER_RUNS_SINCE_KEY)
    expect(startedAt).toBe(String(Date.now()))

    for (let minutes = 0; minutes < 25 * 60; minutes += 5) {
      vi.advanceTimersByTime(5 * 60 * 1000)
      await touchUserRunIndex()
    }

    expect(await fakeRedis.get(USER_RUNS_SINCE_KEY)).toBe(startedAt)
    vi.mocked(mainTaskQueue.getJobs).mockClear()
    const runs = await listTaskRunsForUser('u1', 10)
    expect(runs).toEqual([])
    expect(mainTaskQueue.getJobs).not.toHaveBeenCalled()
  })

  it.each(['list-then-active', 'active-then-list'] as const)(
    'finds a job queued without the index during the first 24 hours without duplicates (%s)',
    async (order) => {
      vi.useFakeTimers({ now: new Date('2026-06-01T00:00:00Z') })
      const fakeRedis = createInMemoryRedisIndex()
      vi.mocked(getRedisConnection).mockReturnValue(fakeRedis as any)

      const unindexedJob = redisJob({
        id: 'old-version-job',
        name: 'ingest-strava',
        timestamp: Date.now() - 10_000,
        processedOn: Date.now() - 10_000,
        data: { options: { tags: ['user:u1'] } },
        getState: vi.fn().mockResolvedValue('active')
      })
      const indexedJob = redisJob({
        id: 'new-version-job',
        name: 'ingest-strava',
        timestamp: Date.now(),
        processedOn: Date.now(),
        data: { options: { tags: ['user:u1'] } },
        getState: vi.fn().mockResolvedValue('active')
      })

      vi.mocked(mainTaskQueue.add).mockResolvedValueOnce(indexedJob as any)
      vi.mocked(mainTaskQueue.getJob).mockImplementation(async (id) =>
        id === 'new-version-job'
          ? (indexedJob as any)
          : id === 'old-version-job'
            ? (unindexedJob as any)
            : undefined
      )
      // Full scan sees both the unindexed job and the indexed job (must dedupe).
      vi.mocked(mainTaskQueue.getJobs).mockImplementation(async (states: any) =>
        states.includes('active') ? ([unindexedJob, indexedJob] as any) : []
      )

      // Record one new job so cw:user-runs-since is set (< 24 h old).
      await dispatchTask('ingest-strava', { userId: 'u1' }, { tags: ['user:u1'] })

      const checkList = async () => {
        const listed = await listTaskRunsForUser('u1', 20)
        expect(listed.map((r) => r.id)).toEqual(['redis:new-version-job', 'redis:old-version-job'])
      }
      const checkActive = async () => {
        const active = await listActiveTaskRuns('ingest-strava', 'u1')
        expect(active.map((r) => r.id).sort()).toEqual([
          'redis:new-version-job',
          'redis:old-version-job'
        ])
      }

      if (order === 'list-then-active') {
        await checkList()
        await checkActive()
      } else {
        await checkActive()
        await checkList()
      }

      // After a 2 h rollback gap where no runs are recorded, cw:user-runs-since expires and
      // the next deploy starts warmup again (still scanning).
      vi.advanceTimersByTime(USER_RUNS_SINCE_TTL_SEC * 1000 + 1)
      expect(await fakeRedis.get(USER_RUNS_SINCE_KEY)).toBeNull()
      await checkList()
    }
  )

  it('reads active runs from the index after 24 h, prunes gone or finished members, and falls back to full scan on index error', async () => {
    const fakeRedis = createInMemoryRedisIndex()
    vi.mocked(getRedisConnection).mockReturnValue(fakeRedis as any)
    await fakeRedis.set(USER_RUNS_SINCE_KEY, String(Date.now() - USER_RUNS_INDEX_WARMUP_MS - 1000))

    const runningJob = redisJob({
      id: 'active-1',
      name: 'ingest-strava',
      getState: vi.fn().mockResolvedValue('active')
    })
    await fakeRedis.sadd(
      'cw:user-active-runs:u1',
      'ingest-strava\0active-1',
      'ingest-strava\0gone-1'
    )
    vi.mocked(mainTaskQueue.getJob).mockImplementation(async (id) =>
      id === 'active-1' ? (runningJob as any) : undefined
    )

    await expect(isTaskRunningForUser('ingest-strava', 'u1')).resolves.toBe(true)
    expect(mainTaskQueue.getJobs).not.toHaveBeenCalled()
    expect(fakeRedis.srem).toHaveBeenCalledWith('cw:user-active-runs:u1', 'ingest-strava\0gone-1')

    // Once completed, it returns false and prunes the finished member.
    runningJob.getState.mockResolvedValue('completed')
    await expect(isTaskRunningForUser('ingest-strava', 'u1')).resolves.toBe(false)
    expect(fakeRedis.srem).toHaveBeenCalledWith('cw:user-active-runs:u1', 'ingest-strava\0active-1')

    // A failing index read falls back to the full scan.
    const fallbackJob = redisJob({
      id: 'fallback-1',
      name: 'ingest-strava',
      getState: vi.fn().mockResolvedValue('waiting')
    })
    fakeRedis.smembers.mockRejectedValue(new Error('index read failed'))
    vi.mocked(mainTaskQueue.getJobs).mockResolvedValueOnce([fallbackJob] as any)
    await expect(isTaskRunningForUser('ingest-strava', 'u1')).resolves.toBe(true)
    expect(mainTaskQueue.getJobs).toHaveBeenCalledWith(
      ['active', 'waiting', 'delayed'],
      0,
      999,
      false
    )

    // If the full scan also fails (Redis outage), it still fails closed.
    vi.mocked(mainTaskQueue.getJobs).mockRejectedValue(new Error('ECONNRESET'))
    await expect(isTaskRunningForUser('ingest-strava', 'u1')).rejects.toThrow(
      /Unable to determine run status/
    )
  })
})

it.each(['redis', 'inline'])(
  'limits awaited Withings children inside %s parents without queueing behind them',
  async (driver) => {
    vi.resetAllMocks()
    vi.stubEnv('TASK_QUEUE_DRIVER', driver)
    const locks = new Set<string>()
    vi.mocked(getRedisConnection).mockReturnValue({
      set: async (key: string) => {
        if (locks.has(key)) return null
        locks.add(key)
        return 'OK'
      },
      eval: async (_script: string, _n: number, key: string) => locks.delete(key)
    } as any)
    vi.mocked(hasTaskHandler).mockReturnValue(true)
    vi.mocked(getCurrentTaskExecution).mockReturnValue({ taskId: 'ingest-all' })
    let active = 0,
      peak = 0
    vi.mocked(executeRegisteredTask).mockImplementation(async () => {
      peak = Math.max(peak, ++active)
      await new Promise((resolve) => setTimeout(resolve, 10))
      active--
      return 'done'
    })
    try {
      const results = await Promise.all(
        [1, 2, 3].map((userId) => dispatchTaskAndWait('ingest-withings', { userId }))
      )
      expect(peak).toBe(2)
      expect(results.every((result) => result.ok)).toBe(true)
      expect(locks.size).toBe(0)
      expect(mainTaskQueue.add).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
    }
  }
)

describe('Withings child slot wait', () => {
  let parent: AbortController
  const set = vi.fn()

  beforeEach(() => {
    vi.resetAllMocks()
    parent = new AbortController()
    vi.useFakeTimers()
    vi.stubEnv('TASK_QUEUE_DRIVER', 'redis')
    vi.mocked(hasTaskHandler).mockReturnValue(true)
    vi.mocked(getCurrentTaskExecution).mockReturnValue({
      taskId: 'ingest-all',
      signal: parent.signal
    })
    vi.mocked(getRedisConnection).mockReturnValue({ set, eval: async () => 1 } as any)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it('starts the child deadline after waiting longer than 15 minutes for a slot', async () => {
    set.mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValue('OK')
    vi.mocked(executeRegisteredTask).mockImplementation(async (_id, _payload, context) => {
      context!.signal!.throwIfAborted()
      return 'done'
    })
    const result = dispatchTaskAndWait('ingest-withings', {})
    await vi.advanceTimersByTimeAsync(901_000)
    await expect(result).resolves.toEqual({ ok: true, output: 'done' })
    expect(set).toHaveBeenCalledTimes(3)
  })

  it('stops waiting when the parent aborts without another attempt', async () => {
    set.mockResolvedValue(null)
    const result = dispatchTaskAndWait('ingest-withings', {}, { retry: { maxAttempts: 3 } })
    await vi.advanceTimersByTimeAsync(0)
    parent.abort()
    await expect(result).resolves.toMatchObject({ ok: false, error: { name: 'AbortError' } })
    expect(set).toHaveBeenCalledTimes(2)
    expect(executeRegisteredTask).not.toHaveBeenCalled()
  })
})
