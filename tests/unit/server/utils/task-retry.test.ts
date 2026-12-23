import { afterEach, describe, expect, it, vi } from 'vitest'
import { getRedisBackoff, redisBackoffStrategy } from '../../../../server/utils/task-dispatcher'
import { BACKGROUND_AI_RETRY, getRetryDelayMs } from '../../../../server/utils/task-retry'
import taskManifest from '../../../../server/utils/task-manifest.json' with { type: 'json' }

vi.mock('../../../../server/utils/queue', () => ({ mainTaskQueue: {} }))

describe('background AI retry schedule', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each([
    'analyze-workout',
    'generate-daily-checkin',
    'generate-athlete-profile',
    'analyze-wellness'
  ])('spreads the attempts of %s over minutes', (id) => {
    const definition = taskManifest.find((task) => task.id === id)
    expect(definition?.retry).toEqual(BACKGROUND_AI_RETRY)

    vi.spyOn(Math, 'random').mockReturnValue(0)
    expect(getRedisBackoff(definition)).toEqual({ type: 'task' })
    expect(
      [1, 2].map((made) => redisBackoffStrategy(made, 'task', undefined, { name: id }))
    ).toEqual([30_000, 240_000])
  })

  it('never waits longer than the maximum', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.999)
    expect(getRetryDelayMs(BACKGROUND_AI_RETRY, 2)).toBe(300_000)
  })

  it('leaves interactive tasks on the short default', () => {
    for (const id of ['execute-chat-turn', 'generate-structured-workout']) {
      const definition = taskManifest.find((task) => task.id === id)
      expect(getRedisBackoff(definition)).toEqual({ type: 'exponential', delay: 1000 })
    }
  })
})
