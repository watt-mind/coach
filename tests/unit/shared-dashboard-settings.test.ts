import { expect, it } from 'vitest'
import { mergeDashboardSettings } from '../../shared/dashboard-settings'

it('keeps the fitness charts and settings that an update leaves out', () => {
  const current = {
    map: 1,
    fitnessCharts: { weight: { visible: false }, sleep: { visible: true } }
  }
  expect(mergeDashboardSettings(current, { fitnessCharts: { sleep: { visible: false } } })).toEqual(
    { map: 1, fitnessCharts: { weight: { visible: false }, sleep: { visible: false } } }
  )
  expect(mergeDashboardSettings(null, { map: 2 })).toEqual({ map: 2 })
})
