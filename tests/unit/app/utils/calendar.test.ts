import { afterEach, describe, expect, it } from 'vitest'
import {
  getCalendarWeekNumber,
  isSameCalendarMonth,
  isSameCalendarWeek,
  shiftCalendarMonth
} from '../../../../app/utils/calendar'

const day = (value: string) => new Date(`${value}T00:00:00Z`)
const key = (date: Date) => date.toISOString().slice(0, 10)

describe('shiftCalendarMonth', () => {
  it('never skips a shorter month', () => {
    expect(key(shiftCalendarMonth(day('2026-01-31'), 1))).toBe('2026-02-28')
    expect(key(shiftCalendarMonth(day('2026-03-31'), -1))).toBe('2026-02-28')
    expect(key(shiftCalendarMonth(day('2028-01-31'), 1))).toBe('2028-02-29')
  })

  it('crosses the year', () => {
    expect(key(shiftCalendarMonth(day('2026-12-15'), 1))).toBe('2027-01-15')
    expect(key(shiftCalendarMonth(day('2026-01-15'), -1))).toBe('2025-12-15')
  })
})

describe('calendar weeks and months', () => {
  const originalTz = process.env.TZ
  afterEach(() => {
    if (originalTz === undefined) delete process.env.TZ
    else process.env.TZ = originalTz
  })

  it.each(['America/Los_Angeles', 'UTC', 'Pacific/Auckland'])(
    'reads the stored calendar day when the runtime is in %s',
    (tz) => {
      process.env.TZ = tz

      expect(getCalendarWeekNumber(day('2026-12-21'))).toBe(52)
      expect(getCalendarWeekNumber(day('2026-12-20'))).toBe(51)
      expect(isSameCalendarWeek(day('2026-12-21'), day('2026-12-27'))).toBe(true)
      expect(isSameCalendarWeek(day('2026-12-21'), day('2026-12-20'))).toBe(false)
      expect(isSameCalendarMonth(day('2026-12-01'), day('2026-12-31'))).toBe(true)
      expect(isSameCalendarMonth(day('2026-12-01'), day('2026-11-30'))).toBe(false)
    }
  )
})
