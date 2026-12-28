import { afterEach, describe, expect, it, vi } from 'vitest'
import { getRedisBackoff, redisBackoffStrategy } from '../../../../server/utils/task-dispatcher'
import {
  BACKGROUND_AI_RETRY,
  getRetryDelayMs,
  isRetryAttempt,
  willRetryTask
} from '../../../../server/utils/task-retry'
import taskManifest from '../../../../server/utils/task-manifest.json' with { type: 'json' }

vi.mock('../../../../server/utils/queue', () => ({ mainTaskQueue: {} }))

describe('background AI retry schedule', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each(['analyze-workout', 'generate-athlete-profile', 'analyze-wellness'])(
    'spreads the attempts of %s over minutes',
    (id) => {
      const definition = taskManifest.find((task) => task.id === id)
      expect(definition?.retry).toEqual(BACKGROUND_AI_RETRY)

      vi.spyOn(Math, 'random').mockReturnValue(0)
      expect(getRedisBackoff(definition)).toEqual({ type: 'task' })
      expect(
        [1, 2].map((made) => redisBackoffStrategy(made, 'task', undefined, { name: id }))
      ).toEqual([30_000, 240_000])
    }
  )

  it('never waits longer than the maximum', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.999)
    expect(getRetryDelayMs(BACKGROUND_AI_RETRY, 2)).toBe(300_000)
  })

  it('leaves interactive tasks on the short default', () => {
    for (const id of [
      'execute-chat-turn',
      'generate-structured-workout',
      'generate-daily-checkin'
    ]) {
      const definition = taskManifest.find((task) => task.id === id)
      expect(getRedisBackoff(definition)).toEqual({ type: 'exponential', delay: 1000 })
    }
  })
})

describe('attempt position', () => {
  const error = new Error('unavailable')
  const drivers: [string, (attempt: number) => any][] = [
    ['Trigger.dev', (number) => ({ ctx: { attempt: { number }, run: { maxAttempts: 3 } } })],
    ['a directly registered handler', (attemptNumber) => ({ attemptNumber, maxAttempts: 3 })]
  ]

  it.each(drivers)('knows whether another attempt follows on %s', (_driver, at) => {
    expect([1, 2, 3].map((attempt) => willRetryTask(error, at(attempt)))).toEqual([
      true,
      true,
      false
    ])
    expect([1, 2].map((attempt) => isRetryAttempt(at(attempt)))).toEqual([false, true])
  })

  it('treats a job that the queue started again as a later attempt', () => {
    expect(isRetryAttempt({ attemptNumber: 1, isRestart: true })).toBe(true)
    expect(isRetryAttempt({ ctx: { attempt: { number: 1, isRestart: true } } })).toBe(true)
    // It still has all attempts that the queue counts.
    expect(willRetryTask(error, { attemptNumber: 1, maxAttempts: 2, isRestart: true })).toBe(true)
  })

  it('has no attempt left after an abort or without a driver', () => {
    const abort = Object.assign(new Error('gone'), { name: 'AbortTaskRunError' })
    expect(willRetryTask(abort, { attemptNumber: 1, maxAttempts: 3 })).toBe(false)
    expect(willRetryTask(error)).toBe(false)
  })
})
