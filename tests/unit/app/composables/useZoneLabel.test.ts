import { computed } from 'vue'
import { expect, it, vi } from 'vitest'

import workout from '../../../../app/i18n/hu/workout.json'
import { useZoneLabel } from '../../../../app/composables/useZoneLabel'
import {
  buildHrZonesFromThreshold,
  buildPaceZonesFromThreshold,
  buildPowerZonesFromFtp
} from '../../../../shared/sport-zones'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => (workout as any)[key] ?? key) })
}))

const zoneLabel = useZoneLabel()

it('translates the names of calculated zones and keeps their number', () => {
  expect(zoneLabel('Z1 Recovery')).toBe('Z1 Regeneráció')
  expect(zoneLabel('Z5c Anaerobic')).toBe('Z5c Anaerob')
  const zones = [
    ...buildPowerZonesFromFtp(250),
    ...buildHrZonesFromThreshold(170),
    ...buildPaceZonesFromThreshold(4)
  ]
  for (const { name } of zones) {
    const label = zoneLabel(name)
    expect(label).not.toContain('zone_name')
    if (!/VO2|Sweet/.test(name)) expect(label).not.toBe(name)
  }
})

it.each(['Z2 My endurance', 'Recovery', 'Z3', ''])('keeps the typed name %j', (name) => {
  expect(zoneLabel(name)).toBe(name)
})
