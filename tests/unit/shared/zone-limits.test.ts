import { describe, expect, it } from 'vitest'
import { assertPossibleSportSettings } from '../../../server/utils/services/profileUpdateService'
import {
  calculateHrZones,
  calculatePaceZones,
  calculatePowerZones
} from '../../../server/utils/zones'
import { areImpossibleZones } from '../../../shared/sport-setting-ranges'
import {
  buildHrZonesFromThreshold,
  buildPaceZonesFromThreshold,
  buildPowerZonesFromFtp
} from '../../../shared/sport-zones'

const zone = (min: any, max: any) => ({ name: 'Z', min, max })

describe('zone limits', () => {
  it('takes the calculated zones, with sweet spot on top', () => {
    for (const zones of [
      buildPowerZonesFromFtp(250),
      calculatePowerZones(250),
      buildHrZonesFromThreshold(170, 190),
      calculateHrZones(170, 190),
      buildPaceZonesFromThreshold(3.33),
      calculatePaceZones(3.33)
    ]) {
      expect(areImpossibleZones(zones)).toBe(false)
    }
  })

  it('takes more than one band on top of the others', () => {
    const zones = [...buildPowerZonesFromFtp(250), zone(160, 190)]
    expect(areImpossibleZones(zones)).toBe(false)
  })

  it('takes a pace typed again where the zone before ends, although it was stored rounded', () => {
    expect(areImpossibleZones([zone(2, 2.78), zone(1000 / 360, 3.2)])).toBe(false)
  })

  it.each([
    ['inverted', [zone(150, 120)]],
    ['without a limit', [zone(0, null)]],
    ['overlapping', [zone(0, 140), zone(130, 160)]],
    ['a new empty zone', [zone(0, 140), zone(0, 0)]]
  ])('refuses %s zones', (_case, zones) => {
    expect(areImpossibleZones(zones)).toBe(true)
  })

  it('refuses them only when they were changed', () => {
    const hrZones = [zone(150, 120)]
    const stored = [{ id: 's1', hrZones }]
    expect(() => assertPossibleSportSettings([{ id: 's1', hrZones }], stored)).not.toThrow()
    expect(() =>
      assertPossibleSportSettings([{ id: 's1', hrZones: [zone(160, 120)] }], stored)
    ).toThrow('Each zone needs')
  })
})
