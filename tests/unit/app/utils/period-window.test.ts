import { describe, expect, it } from 'vitest'
import { dayKey, getPeriodWindow, weekStartMonday } from '../../../../app/utils/period-window'

const day = (key: string) => new Date(`${key}T00:00:00Z`)
const keys = (window: ReturnType<typeof getPeriodWindow>) =>
  [window.previousStart, window.previousEnd, window.currentStart, window.currentEnd].map(dayKey)

describe('period window', () => {
  it('ends on the given day and counts it', () => {
    expect(keys(getPeriodWindow(day('2026-12-25'), 7))).toEqual([
      '2026-12-12',
      '2026-12-18',
      '2026-12-19',
      '2026-12-25'
    ])
  })

  it('starts the year on January 1', () => {
    expect(keys(getPeriodWindow(day('2026-01-02'), 'YTD'))).toEqual([
      '2025-12-30',
      '2025-12-31',
      '2026-01-01',
      '2026-01-02'
    ])
  })

  it('starts a week on Monday', () => {
    expect(dayKey(weekStartMonday(day('2026-12-27')))).toBe('2026-12-21')
  })
})
