import { describe, expect, it } from 'vitest'
import { isWithinPreferredEmailTime } from '../../../../server/utils/email-schedule'

describe('isWithinPreferredEmailTime', () => {
  const at = (time: string) =>
    isWithinPreferredEmailTime({
      timezone: 'UTC',
      preferredTime: '23:30',
      now: new Date(`2026-12-21T${time}:00Z`)
    })

  it('accepts the minutes around the preferred time', () => {
    expect(at('23:00')).toBe(true)
    expect(at('23:59')).toBe(true)
  })

  it('does not reach across midnight to the start of the same day', () => {
    expect(at('00:20')).toBe(false)
  })

  // The daily email job runs every 15 minutes and opens its window 15 minutes early.
  const runsInWindow = (timezone: string, preferredTime: string, from: string, hours = 24) =>
    Array.from(
      { length: hours * 4 },
      (_, i) => new Date(Date.parse(from) + i * 15 * 60_000)
    ).filter((now) => isWithinPreferredEmailTime({ timezone, preferredTime, now, leadMinutes: 15 }))

  it('has a run in the window all day in whole, half and 45-minute zones', () => {
    for (const [timezone, midnight] of [
      ['UTC', '2026-01-05T00:00:00Z'],
      ['Asia/Kolkata', '2026-01-04T18:30:00Z'],
      ['Asia/Kathmandu', '2026-01-04T18:15:00Z'],
      ['Pacific/Chatham', '2026-01-04T10:15:00Z']
    ]) {
      for (let minute = 0; minute < 24 * 60; minute += 11) {
        const time = new Date(minute * 60_000).toISOString().slice(11, 16)
        const runs = runsInWindow(timezone!, time, midnight!).length
        expect(runs, `${timezone} ${time}`).toBeGreaterThanOrEqual(1)
        expect(runs, `${timezone} ${time}`).toBeLessThanOrEqual(6)
      }
    }
  })

  it('reaches times that daylight saving skips', () => {
    // New York jumps from 02:00 to 03:00 on 8 March 2026.
    for (const time of ['02:00', '02:15', '02:30', '02:59']) {
      expect(runsInWindow('America/New_York', time, '2026-03-08T05:00:00Z', 23)).not.toEqual([])
    }
  })
})
