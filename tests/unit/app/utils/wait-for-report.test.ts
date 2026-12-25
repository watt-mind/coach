import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { waitForReport } from '../../../../app/utils/wait-for-report'

describe('waitForReport', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const settled = (promise: Promise<void>) => {
    const state = { done: false }
    void promise.then(() => (state.done = true))
    return state
  }

  it.each(['COMPLETED', 'FAILED'])('waits until the report is %s', async (end) => {
    const fetchReport = vi
      .fn()
      .mockResolvedValueOnce({ status: 'PENDING' })
      .mockResolvedValueOnce({ status: 'PROCESSING' })
      .mockResolvedValue({ status: end })
    const state = settled(waitForReport('report-1', fetchReport))

    await vi.advanceTimersByTimeAsync(6000)
    expect(state.done).toBe(false)
    await vi.advanceTimersByTimeAsync(3000)
    expect(state.done).toBe(true)
  })

  it('gives up when the report cannot be read', async () => {
    const state = settled(waitForReport('report-1', vi.fn().mockRejectedValue(new Error('404'))))

    await vi.advanceTimersByTimeAsync(3000)
    expect(state.done).toBe(true)
  })

  it.each([
    ['stays in progress', async () => ({ status: 'PROCESSING' })],
    ['never answers', () => new Promise<{ status: string }>(() => {})]
  ])('gives up after the timeout when the report %s', async (_, fetchReport) => {
    const state = settled(waitForReport('report-1', fetchReport))

    await vi.advanceTimersByTimeAsync(90_000)
    expect(state.done).toBe(true)
  })
})
