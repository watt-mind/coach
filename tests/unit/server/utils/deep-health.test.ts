import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startWorkerHeartbeat } from '../../../../server/utils/worker-heartbeat'

const get = vi.fn()
const canUpload = vi.fn()
vi.mock('../../../../server/utils/queue', () => ({ getRedisConnection: () => ({ get }) }))
vi.mock('../../../../server/utils/storage', () => ({
  isStorageConfigured: () => !!process.env.GCS_KEY_JSON,
  canUploadPublicAssets: () => canUpload()
}))

async function deepHealth() {
  vi.resetModules()
  const { getDeepHealth } = await import('../../../../server/utils/deep-health')
  return getDeepHealth
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubEnv('REDIS_URL', 'redis://cache')
  vi.stubEnv('GCS_KEY_JSON', '{}')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  get.mockReset().mockResolvedValue('{"commit":"abc"}')
  canUpload.mockReset().mockResolvedValue(true)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('the deep health check', () => {
  it('reports the version of the worker', async () => {
    expect(await (await deepHealth())()).toEqual({
      redis: { status: 'ok' },
      storage: { status: 'ok' },
      worker: { status: 'ok', commit: 'abc' }
    })
  })

  it('tells a missing worker from a Redis that does not answer', async () => {
    get.mockResolvedValue(null)
    expect((await (await deepHealth())()).worker.status).toBe('missing')

    get.mockReturnValue(new Promise(() => {}))
    const result = (await deepHealth())()
    await vi.advanceTimersByTimeAsync(4_000)
    expect(await result).toMatchObject({
      redis: { status: 'failed' },
      worker: { status: 'unknown' }
    })
  })

  it('shows no details of an error', async () => {
    get.mockRejectedValue(new Error('redis://:secret@cache'))
    canUpload.mockRejectedValue(new Error('secret'))
    const result = await (await deepHealth())()
    expect(result).toMatchObject({ redis: { status: 'failed' }, storage: { status: 'failed' } })
    expect(JSON.stringify(result)).not.toContain('secret')
  })

  it('says when something is not set up', async () => {
    vi.stubEnv('REDIS_URL', '')
    vi.stubEnv('GCS_KEY_JSON', '')
    expect(await (await deepHealth())()).toMatchObject({
      redis: { status: 'not_configured' },
      storage: { status: 'not_configured' }
    })
  })

  it('answers many questions with one check', async () => {
    const ask = await deepHealth()
    await Promise.all([ask(), ask(), ask()])
    expect(get).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(5_000)
    await ask()
    expect(get).toHaveBeenCalledTimes(2)
  })
})

describe('the heartbeat of the worker', () => {
  it('reports the version while every queue is handled, and expires', () => {
    vi.stubEnv('COMMIT_SHA', 'abc')
    const redis = { status: 'ready', set: vi.fn().mockResolvedValue('OK') }
    let running = true
    const stop = startWorkerHeartbeat(redis, [
      { isRunning: () => true },
      { isRunning: () => running }
    ])
    expect(redis.set).not.toHaveBeenCalled()
    vi.advanceTimersByTime(10_000)
    expect(redis.set).toHaveBeenCalledExactlyOnceWith(
      'worker:heartbeat',
      '{"commit":"abc"}',
      'EX',
      30
    )

    running = false
    vi.advanceTimersByTime(10_000)
    running = true
    redis.status = 'reconnecting'
    vi.advanceTimersByTime(10_000)
    redis.status = 'ready'
    stop()
    vi.advanceTimersByTime(10_000)
    expect(redis.set).toHaveBeenCalledTimes(1)
  })
})
