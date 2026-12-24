import { describe, expect, it } from 'vitest'
import { resolveAnalyticsTimeRange } from '../../../../app/utils/analytics-time-range'

describe('resolveAnalyticsTimeRange', () => {
  const now = new Date(2026, 5, 15, 12)
  const yearToDate = {
    startDate: new Date(2026, 0, 1).toISOString(),
    endDate: now.toISOString()
  }

  it.each([
    ['the current format', { type: 'ytd', value: 'ytd' }],
    ['charts saved as rolling', { type: 'rolling', value: 'ytd' }]
  ])('resolves year to date for %s', (_label, range) => {
    expect(resolveAnalyticsTimeRange(range, now)).toEqual(yearToDate)
  })

  it('resolves a rolling range', () => {
    expect(resolveAnalyticsTimeRange({ type: 'rolling', value: '7d' }, now)).toEqual({
      startDate: new Date(2026, 5, 8, 12).toISOString(),
      endDate: now.toISOString()
    })
  })

  it('passes fixed dates through', () => {
    const range = { startDate: '2026-01-01', endDate: '2026-02-01' }
    expect(resolveAnalyticsTimeRange({ type: 'fixed', ...range }, now)).toEqual(range)
  })
})
