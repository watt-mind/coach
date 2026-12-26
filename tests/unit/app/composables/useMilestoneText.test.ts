import { expect, it, vi } from 'vitest'
import { useMilestoneText } from '../../../../app/composables/useMilestoneText'
import texts from '../../../../app/i18n/en/activities.json'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({
    t: {
      value: (key: keyof typeof texts, params: Record<string, string> = {}) =>
        texts[key].replace(/\{(\w+)\}/g, (_, name) => params[name]!)
    }
  })
}))

vi.mock('../../../../app/composables/useDistanceUnits', () => ({
  useDistanceUnits: () => ({
    units: { value: 'Miles' },
    elevationValue: (value: number) => value,
    elevationUnit: { value: 'm' }
  })
}))

it.each([
  ['POWER_20M', 'W', 'Best power 20 min: 250 W'],
  ['RUN_POWER_20M', 'W', 'Best running power 20 min: 250 W'],
  ['OTHER_POWER_20M', 'W', 'Best power in other sports 20 min: 250 W'],
  ['RUN_ELEVATION_GAIN', 'm', 'Biggest climb on a run: 250 m'],
  ['RUN_1K', 's', 'Fastest 1 km: 4:10']
])('names the calendar milestone %s', (metric, unit, title) => {
  const milestone = { source: 'pb', metric, unit, value: 250, title: metric } as any
  expect(useMilestoneText().milestoneTitle(milestone)).toBe(title)
})

it('writes a threshold pace in the units of the athlete', () => {
  const milestone = { source: 'threshold', metric: 'THRESHOLD_PACE', value: 300, title: '' } as any
  expect(useMilestoneText().milestoneTitle(milestone)).toContain('8:03/mi')
})
