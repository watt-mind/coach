import { expect, it } from 'vitest'
import { mergeDashboardSettings } from '../../shared/dashboard-settings'

it('keeps the charts and settings that an update leaves out', () => {
  const current = {
    map: 1,
    fitnessCharts: { weight: { visible: false }, sleep: { visible: true } }
  }
  expect(mergeDashboardSettings(current, { fitnessCharts: { sleep: { visible: false } } })).toEqual(
    { map: 1, fitnessCharts: { weight: { visible: false }, sleep: { visible: false } } }
  )
  const nutritionCharts = { timeline: { mergeWindows: false }, horizon: { opacity: 0.1 } }
  expect(
    mergeDashboardSettings({ nutritionCharts }, { nutritionCharts: { horizon: { opacity: 0.5 } } })
      .nutritionCharts
  ).toEqual({ timeline: { mergeWindows: false }, horizon: { opacity: 0.5 } })
  expect(mergeDashboardSettings(null, { map: 2 })).toEqual({ map: 2 })
})
