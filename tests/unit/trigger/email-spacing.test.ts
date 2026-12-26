import { it, expect, vi } from 'vitest'
import { dailyStartDelays, remainingDelay } from '../../../trigger/daily-recommendation-email'
vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))
it('keeps normal spacing but schedules all 80 starts before local midnight', () => {
  const midnight = Date.parse('2026-03-09T04:00Z')
  const deadlines = Array(80).fill(midnight)
  expect(dailyStartDelays(new Date(midnight - 3600000), deadlines, 15000)[1]).toBe(15000)
  const now = new Date(midnight - 900000)
  const delays = dailyStartDelays(now, deadlines, 15000)
  expect(delays[1]).toBeGreaterThan(0)
  expect(+now + delays[79]!).toBeLessThan(midnight)
})

it('keeps spacing for other zones and checks the clock again after slow requests', () => {
  const now = new Date('2026-03-09T03:58:59Z')
  const cutOff = +now + 61000
  const delays = dailyStartDelays(now, [cutOff, cutOff, cutOff, cutOff + 3600000], 600)
  expect(delays).toEqual([0, 500, 1000, 1800])
  const clock = vi.spyOn(Date, 'now')
  try {
    clock.mockReturnValue(cutOff - 60100)
    expect(remainingDelay(cutOff, 1000)).toBe(100)
    clock.mockReturnValue(cutOff)
    expect(remainingDelay(cutOff, 1000)).toBeNull()
  } finally {
    clock.mockRestore()
  }
})
