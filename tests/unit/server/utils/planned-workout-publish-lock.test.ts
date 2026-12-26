import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ locks: new Map<string, string>(), connect: vi.fn() }))

vi.mock('ioredis', () => ({
  default: class {
    status = 'wait'
    on() {}
    async connect() {
      await h.connect()
      this.status = 'ready'
    }
    async set(key: string, value: string) {
      if (h.locks.has(key)) return null
      h.locks.set(key, value)
      return 'OK'
    }
    async eval(_script: string, _keys: number, key: string, owner: string) {
      return h.locks.get(key) === owner && h.locks.delete(key) ? 1 : 0
    }
  }
}))

describe('withPlannedWorkoutPublishLock', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.stubEnv('REDIS_URL', 'redis://localhost:6379')
    vi.stubEnv('TASK_QUEUE_DRIVER', 'redis')
    h.locks.clear()
    h.connect.mockReset()
  })
  afterEach(() => vi.unstubAllEnvs())

  const load = () => import('../../../../server/utils/planned-workout-publish-lock')

  it('runs the publications of one workout one after the other', async () => {
    const { withPlannedWorkoutPublishLock } = await load()
    const events: string[] = []
    const run = (name: string) =>
      withPlannedWorkoutPublishLock('w1', async () => {
        events.push(`${name} start`)
        await new Promise((resolve) => setTimeout(resolve, 20))
        events.push(`${name} end`)
      })

    await Promise.all([run('a'), run('b')])

    expect(events).toEqual(['a start', 'a end', 'b start', 'b end'])
    expect(h.locks.size).toBe(0)
  })

  it('gives the lock back when the publication fails', async () => {
    const { withPlannedWorkoutPublishLock } = await load()

    await expect(
      withPlannedWorkoutPublishLock('w1', async () => {
        throw new Error('503')
      })
    ).rejects.toThrow('503')
    expect(h.locks.size).toBe(0)
  })

  it('publishes without a lock while Redis is away', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    h.connect.mockRejectedValue(new Error('ECONNREFUSED'))
    const { withPlannedWorkoutPublishLock } = await load()

    await expect(withPlannedWorkoutPublishLock('w1', async () => 'done')).resolves.toBe('done')
  })
})
