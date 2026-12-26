import { describe, expect, it } from 'vitest'
import {
  alignPreviousPeriod,
  resolveAnalyticsTimeRange,
  resolvePreviousTimeRange
} from '../../../../app/utils/analytics-time-range'

const DAY_MS = 24 * 60 * 60 * 1000

describe('resolveAnalyticsTimeRange', () => {
  const today = new Date('2026-06-15T00:00:00.000Z')
  const endDate = '2026-06-15T23:59:59.999Z'

  it.each([
    ['the current format', { type: 'ytd', value: 'ytd' }],
    ['charts saved as rolling', { type: 'rolling', value: 'ytd' }]
  ])('resolves year to date for %s', (_label, range) => {
    expect(resolveAnalyticsTimeRange(range, today)).toEqual({
      startDate: '2026-01-01T00:00:00.000Z',
      endDate
    })
  })

  it('counts today as one of the days of a rolling range', () => {
    expect(resolveAnalyticsTimeRange({ type: 'rolling', value: '7d' }, today)).toEqual({
      startDate: '2026-06-09T00:00:00.000Z',
      endDate
    })
  })

  it('puts a previous period of the same number of days right before', () => {
    const range = resolveAnalyticsTimeRange({ type: 'rolling', value: '90d' }, today)
    const previous = resolvePreviousTimeRange(range)!

    for (const { startDate, endDate } of [range, previous]) {
      expect((Date.parse(endDate!) + 1 - Date.parse(startDate!)) / DAY_MS).toBe(90)
    }
    expect(Date.parse(previous.endDate) + 1).toBe(Date.parse(range.startDate!))
  })

  it('passes fixed dates through', () => {
    const range = { startDate: '2026-01-01', endDate: '2026-02-01' }
    expect(resolveAnalyticsTimeRange({ type: 'fixed', ...range }, today)).toEqual(range)
  })
})

describe('alignPreviousPeriod', () => {
  it('matches weeks by their distance from the start of the period', () => {
    expect(
      alignPreviousPeriod(
        [10, 30],
        { labels: ['2026-05-04', '2026-05-18'], startDate: '2026-05-05T00:00:00.000Z' },
        {
          labels: ['2026-06-01', '2026-06-08', '2026-06-15'],
          startDate: '2026-06-02T00:00:00.000Z'
        },
        'weekly'
      )
    ).toEqual([10, null, 30])
  })

  it('leaves points with their own x value alone', () => {
    const points = [{ x: 5, y: 300 }]
    expect(
      alignPreviousPeriod(points, { labels: [], startDate: '2026-05-05' }, { labels: [] })
    ).toBe(points)
  })
})

describe('resolvePreviousTimeRange by bucket', () => {
  const range = (start: string, end: string) => ({
    startDate: `${start}T00:00:00.000Z`,
    endDate: `${end}T23:59:59.999Z`
  })

  it.each([
    ['monthly', range('2026-12-01', '2026-12-31'), range('2026-11-01', '2026-11-30')],
    ['monthly', range('2026-11-27', '2026-12-26'), range('2026-10-27', '2026-11-26')],
    ['monthly', range('2026-01-01', '2026-12-26'), range('2025-01-01', '2025-12-26')],
    ['monthly', range('2026-11-30', '2026-12-30'), range('2026-09-30', '2026-10-30')],
    // 31 days from a Tuesday cover five weeks, and so does the range five weeks earlier
    ['weekly', range('2026-12-01', '2026-12-31'), range('2026-10-27', '2026-11-26')],
    ['daily', range('2026-12-01', '2026-12-31'), range('2026-10-31', '2026-11-30')]
  ])('compares a %s chart of %j with %j', (grouping, current, previous) => {
    expect(resolvePreviousTimeRange(current, grouping)).toEqual(previous)
  })
})
