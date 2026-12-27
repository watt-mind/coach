import { describe, expect, it } from 'vitest'
import { buildWidgetConfig } from '../../../../app/utils/analytics-builder'
import { resolveChartGrouping } from '../../../../app/utils/analytics-presets'
import {
  resolveAnalyticsTimeRange,
  resolvePreviousTimeRange
} from '../../../../app/utils/analytics-time-range'

const saved = {
  source: 'workouts',
  type: 'line',
  grouping: 'daily',
  timeRange: {
    type: 'fixed',
    startDate: '2026-06-01T00:00:00.000Z',
    endDate: '2026-08-31T23:59:59.999Z'
  },
  metrics: [{ field: 'durationSec', aggregation: 'sum' }],
  filters: [{ field: 'durationSec', operator: 'gt', value: 3600 }],
  scope: { target: 'self' }
}
const state = () => ({ ...structuredClone(saved), name: 'Renamed' })

describe('chart builder config', () => {
  it('keeps the filters and the fixed range of a renamed chart', () => {
    expect(buildWidgetConfig(saved, state())).toEqual({ ...saved, name: 'Renamed' })
  })

  it('takes a newly chosen range and drops the filters of another source', () => {
    const config = buildWidgetConfig(saved, {
      ...state(),
      source: 'wellness',
      timeRange: { ...saved.timeRange, value: '30d' }
    })

    expect(config.timeRange).toEqual({ type: 'rolling', value: '30d' })
    expect(config.filters).toBeUndefined()
  })
})

describe('weekly peak power trend', () => {
  it('compares as many weeks as it shows', () => {
    const grouping = resolveChartGrouping({ presetOptions: { mode: 'peak-power-trend' } })
    const current = resolveAnalyticsTimeRange(
      { type: 'rolling', value: '90d' },
      new Date('2026-12-27T00:00:00.000Z')
    )
    const previous = resolvePreviousTimeRange(current, grouping)!
    const weeks = ({ startDate, endDate }: { startDate?: string; endDate?: string }) => {
      const monday = (date: string) => {
        const day = new Date(date)
        day.setUTCHours(0, 0, 0, 0)
        return day.getTime() - ((day.getUTCDay() + 6) % 7) * 86_400_000
      }
      return (monday(endDate!) - monday(startDate!)) / (7 * 86_400_000) + 1
    }

    expect(weeks(previous)).toBe(weeks(current))
  })
})
