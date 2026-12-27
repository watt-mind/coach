import { describe, expect, it, vi } from 'vitest'
import { fetchDashboardToday, scheduledWorkoutSummary } from '../../../../app/utils/dashboard-today'

const ride = { title: 'Ride', type: 'Ride', durationSec: 4500, tss: 54 }
describe('dashboard first render', () => {
  it('uses the next open session, excluding rest, completed and skipped plans', () => {
    const other = [
      { ...ride, completed: true },
      { type: 'Rest' },
      { ...ride, completionStatus: 'SKIPPED' }
    ]
    expect(scheduledWorkoutSummary([], null)).toBeNull()
    expect(scheduledWorkoutSummary(other, null)).toBeNull()
    expect(scheduledWorkoutSummary([...other, ride, { title: 'Later' }], null)).toEqual({
      title: 'Ride',
      details: '1h 15m · 54 TSS'
    })
    expect(scheduledWorkoutSummary([{ title: 'Run', tss: 0 }], null)?.details).toBe('')
  })

  it('keeps simultaneous requests independent and forwards the setup choice', async () => {
    const load = (title: string) =>
      vi
        .fn()
        .mockResolvedValueOnce({ activationComplete: true })
        .mockResolvedValueOnce([{ title }])
        .mockResolvedValueOnce(null)
    const a = load('A')
    const b = load('B')
    const results = Promise.all([
      fetchDashboardToday(a as any, true),
      fetchDashboardToday(b as any, false)
    ])
    expect(a).toHaveBeenCalledTimes(3)
    expect(b).toHaveBeenCalledTimes(3)
    expect(a.mock.calls[0]?.[1].query).toEqual({ connectLater: '1' })
    expect(b.mock.calls[0]?.[1].query).toBeUndefined()
    expect(await results).toMatchObject([
      { workouts: [{ title: 'A' }] },
      { workouts: [{ title: 'B' }] }
    ])
  })

  it('discards partial results on failure or when the internal fetch ignores abort', async () => {
    const failed = vi.fn().mockRejectedValue(new Error('unavailable'))
    expect(await fetchDashboardToday(failed as any, false)).toBeNull()
    vi.useFakeTimers()
    try {
      const stalled = vi
        .fn()
        .mockResolvedValueOnce({})
        .mockResolvedValueOnce([ride])
        .mockReturnValue(new Promise(() => {}))
      const result = fetchDashboardToday(stalled as any, false)
      await vi.advanceTimersByTimeAsync(300)
      expect(await result).toBeNull()
      expect(stalled.mock.calls[2]?.[1].signal.aborted).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
})

it.each(['rest', 'reduce_intensity', 'modify'])(
  'withholds the planned session when completed advice says %s',
  (recommendation) => {
    expect(scheduledWorkoutSummary([ride], { status: 'COMPLETED', recommendation })).toBeNull()
  }
)
