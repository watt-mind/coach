import { describe, expect, it } from 'vitest'
import { withoutImpossibleValues } from './impossible-import-values'

const hour = 3600

describe('withoutImpossibleValues', () => {
  it.each([
    ['Ride', 1500, hour, 1500],
    ['Ride', 909_389, 5 * hour, null],
    ['Ride', -40, hour, null],
    ['VirtualRide', 0, hour, 0],
    ['Run', 4000, hour, null],
    ['MountainBikeRide', 4000, hour, 4000],
    ['AlpineSki', 12_000, 4 * hour, 12_000],
    ['Walk', 300, 60, 300],
    ['Ride', 900, 0, 900]
  ])('%s with %i m in %i s keeps %s', (type, elevationGain, durationSec, expected) => {
    expect(withoutImpossibleValues({ type, elevationGain, durationSec })).toEqual({
      type,
      elevationGain: expected,
      durationSec
    })
  })

  it('judges a partial update by the stored duration and sport', () => {
    const stored = { type: 'Ride', durationSec: hour }
    expect(withoutImpossibleValues({ elevationGain: 20_000 }, stored)).toEqual({
      elevationGain: null
    })
    expect(withoutImpossibleValues({ title: 'Ride' }, stored)).toEqual({ title: 'Ride' })
  })

  it('empties a heart rate of 0', () => {
    expect(withoutImpossibleValues({ averageHr: 0, maxHr: 0 })).toEqual({
      averageHr: null,
      maxHr: null
    })
    expect(withoutImpossibleValues({ averageHr: 120, maxHr: null })).toEqual({
      averageHr: 120,
      maxHr: null
    })
  })
})
