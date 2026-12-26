import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Job } from 'bullmq'
import { acquireExclusiveLock, type LockStore } from '../../../server/utils/exclusive-lock'
import { createKeyedLimiter, processMainTaskJob } from '../../../cli/worker/start'
import { registerCanonicalTaskHandler } from '../../../server/utils/task-registry'
import { triggerWorkoutDeduplicationIfEnabled } from '../../../server/utils/trigger-workout-deduplication'

const { add } = vi.hoisted(() => ({ add: vi.fn(async () => ({ id: 'job' })) }))
vi.mock('../../../server/utils/queue', () => ({
  mainTaskQueue: { add },
  webhookQueue: {},
  pingQueue: {},
  streamsQueue: {}
}))
vi.mock('../../../server/utils/task-run-events', () => ({
  publishTaskRunUpdateEvent: vi.fn(async () => {})
}))
vi.mock('../../../server/utils/ingestion-settings', () => ({
  shouldAutoDeduplicateWorkoutsAfterIngestion: async () => true
}))

/** The two scripts of the lock, on a map. */
function createStore() {
  const values = new Map<string, string>()
  const store: LockStore = {
    set: async (key, value) => (values.has(key) ? null : (values.set(key, value), 'OK')),
    eval: vi.fn(async (script, _keys, key, owner) => {
      const isRelease = script.includes("'del'")
      if (!isRelease && !values.has(String(key))) values.set(String(key), String(owner))
      if (values.get(String(key)) !== owner) return 0
      if (isRelease) values.delete(String(key))
      return 1
    })
  }
  return { store, values }
}

beforeEach(() => {
  vi.stubEnv('TASK_QUEUE_DRIVER', 'redis')
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

it.each(['one worker', 'two workers'])(
  'runs one deduplication per athlete at a time on %s and none gets lost',
  async (setup) => {
    const { store } = createStore()
    const createWorker = () => createKeyedLimiter((key) => acquireExclusiveLock(store, key))
    const firstWorker = createWorker()
    const secondWorker = setup === 'one worker' ? firstWorker : createWorker()

    let finish = () => {}
    const running = new Promise<void>((resolve) => (finish = resolve))
    const started: string[] = []
    registerCanonicalTaskHandler('deduplicate-workouts', async ({ userId }) => {
      started.push(userId)
      if (started.length === 1) await running
    })
    const createJob = async (id: string, userId: string) => {
      add.mockClear()
      await triggerWorkoutDeduplicationIfEnabled(userId)
      const [name, data] = add.mock.calls[0] as any
      const moveToDelayed = vi.fn(async () => {})
      return { id, name, data, opts: {}, attemptsMade: 0, timestamp: 0, moveToDelayed } as any
    }

    const first = processMainTaskJob(await createJob('1', 'a'), firstWorker, 'token')
    const second = await createJob('2', 'a')
    await expect(processMainTaskJob(second as Job, secondWorker, 'token')).rejects.toMatchObject({
      name: 'DelayedError'
    })
    expect(second.moveToDelayed).toHaveBeenCalledOnce()
    await processMainTaskJob(await createJob('3', 'b'), secondWorker, 'token')
    expect(started).toEqual(['a', 'b'])

    finish()
    await first
    await processMainTaskJob(second as Job, secondWorker, 'token')
    expect(started).toEqual(['a', 'b', 'a'])
  }
)

it('leaves a worker slot free when long imports of several athletes run', async () => {
  const limiter = createKeyedLimiter()
  let finish = () => {}
  const running = new Promise<void>((resolve) => (finish = resolve))
  registerCanonicalTaskHandler('ingest-all', () => running)
  registerCanonicalTaskHandler('ingest-fit-file', async () => 'file')
  const createJob = (id: string, name: string, maxDuration: number) => {
    const data = { options: { maxDuration, tags: [`user:${id}`] } }
    const moveToDelayed = vi.fn(async () => {})
    return { id, name, data, opts: {}, attemptsMade: 0, timestamp: 0, moveToDelayed } as any
  }
  const process = (job: Job) => processMainTaskJob(job, limiter, 'token', 2)

  const imports = ['a', 'b'].map((id) => process(createJob(id, 'ingest-all', 21600)))
  await expect(process(createJob('c', 'ingest-all', 21600))).rejects.toMatchObject({
    name: 'DelayedError'
  })
  await expect(process(createJob('d', 'ingest-fit-file', 600))).resolves.toBe('file')

  finish()
  await Promise.all(imports)
  await process(createJob('c', 'ingest-all', 21600))
})

it('renews the lock while the work goes on and leaves the lock of another worker alone', async () => {
  vi.useFakeTimers()
  const { store, values } = createStore()
  const release = await acquireExclusiveLock(store, 'a')

  await vi.advanceTimersByTimeAsync(45_000)
  expect(store.eval).toHaveBeenCalledTimes(2)

  values.delete('task-lock:a')
  await vi.advanceTimersByTimeAsync(20_000)
  expect(await acquireExclusiveLock(store, 'a')).toBeNull()

  values.set('task-lock:a', 'other-worker')
  await release!()
  expect(values.get('task-lock:a')).toBe('other-worker')
  await vi.advanceTimersByTimeAsync(45_000)
  expect(store.eval).toHaveBeenCalledTimes(4)
})
