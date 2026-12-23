import { describe, expect, it } from 'vitest'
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
  it('numbers ISO weeks, also around the new year', () => {
    expect(getCalendarWeekNumber(day('2026-12-20'))).toBe(51)
    expect(getCalendarWeekNumber(day('2026-12-21'))).toBe(52)
    expect(getCalendarWeekNumber(day('2027-01-03'))).toBe(53)
    expect(getCalendarWeekNumber(day('2027-01-04'))).toBe(1)
    expect(getCalendarWeekNumber(day('2024-12-30'))).toBe(1)
  })

  it('compares weeks from Monday to Sunday', () => {
    expect(isSameCalendarWeek(day('2026-12-21'), day('2026-12-27'))).toBe(true)
    expect(isSameCalendarWeek(day('2026-12-21'), day('2026-12-20'))).toBe(false)
    expect(isSameCalendarWeek(day('2026-12-28'), day('2027-01-03'))).toBe(true)
  })

  it('compares months by the stored day', () => {
    expect(isSameCalendarMonth(day('2026-12-01'), day('2026-12-31'))).toBe(true)
    expect(isSameCalendarMonth(day('2026-12-01'), day('2026-11-30'))).toBe(false)
    expect(isSameCalendarMonth(day('2026-12-01'), day('2025-12-01'))).toBe(false)
  })
})
