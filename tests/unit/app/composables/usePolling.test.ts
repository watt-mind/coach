import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { usePolling } from '../../../../app/composables/usePolling'

describe('usePolling', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('stops polling when checkFn succeeds', async () => {
    const fetchFn = vi
      .fn()
      .mockResolvedValueOnce({ done: false })
      .mockResolvedValueOnce({ done: true })
    const onSuccess = vi.fn()

    const { poll } = usePolling()
    void poll(fetchFn, (d) => d.done, { interval: 100, maxAttempts: 5, onSuccess })

    await vi.advanceTimersByTimeAsync(100)
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(onSuccess).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(100)
    expect(fetchFn).toHaveBeenCalledTimes(2)
    expect(onSuccess).toHaveBeenCalledWith({ done: true })

    await vi.advanceTimersByTimeAsync(500)
    expect(fetchFn).toHaveBeenCalledTimes(2)
  })

  it('cancels pending timers on scope dispose and explicit stop()', async () => {
    const fetchFn = vi.fn().mockResolvedValue({ done: false })
    const onSuccess = vi.fn()
    const onMaxAttemptsReached = vi.fn()

    const scope = effectScope()
    scope.run(() => {
      const { poll } = usePolling()
      void poll(fetchFn, (d) => d.done, {
        interval: 100,
        maxAttempts: 5,
        onSuccess,
        onMaxAttemptsReached
      })
    })

    await vi.advanceTimersByTimeAsync(100)
    expect(fetchFn).toHaveBeenCalledTimes(1)

    scope.stop()

    await vi.advanceTimersByTimeAsync(1000)
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(onSuccess).not.toHaveBeenCalled()
    expect(onMaxAttemptsReached).not.toHaveBeenCalled()
  })
})
