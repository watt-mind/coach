import { describe, expect, it } from 'vitest'
import {
  ANALYTICS_SYSTEM_PRESETS,
  resolveChartOverlays
} from '../../../../app/utils/analytics-presets'

const days = [
  { id: 'rolling-7d', label: '7D avg', type: 'rollingAverage' as const, window: 7 },
  { id: 'rolling-30d', label: '30D avg', type: 'rollingAverage' as const, window: 30 }
]
const shown = (config: object) =>
  resolveChartOverlays(config).map((overlay) => [overlay.label, overlay.window])

describe('averages of a chart', () => {
  it.each([{ grouping: 'weekly' }, { presetOptions: { mode: 'session-density' } }])(
    'reads the saved day averages of a weekly chart as weeks: %j',
    (config) => {
      const overlaySettings = { active: ['rolling-7d', 'rolling-30d'] }
      expect(shown({ ...config, availableOverlays: days, overlaySettings })).toEqual([
        ['4 week avg', 4],
        ['12 week avg', 12]
      ])
    }
  )

  it('keeps days on a daily chart', () => {
    expect(
      shown({ grouping: 'daily', availableOverlays: days, defaultOverlays: ['rolling-7d'] })
    ).toEqual([['7D avg', 7]])
  })

  it('offers no day averages on weekly presets', () => {
    const offered = ANALYTICS_SYSTEM_PRESETS.filter((preset) => preset.grouping === 'weekly')
      .flatMap((preset) => preset.availableOverlays || [])
      .map((overlay) => overlay.id)
    expect(offered).toContain('rolling-4w')
    expect(offered).not.toContain('rolling-7d')
    expect(offered).not.toContain('rolling-30d')
  })
})
