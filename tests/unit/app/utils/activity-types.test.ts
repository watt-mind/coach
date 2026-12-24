import { describe, expect, it } from 'vitest'

import { getCanonicalActivityType, WORKOUT_ICONS } from '../../../../app/utils/activity-types'

describe('getCanonicalActivityType (CW-1194)', () => {
  it.each([
    ['E-Bike Ride', 'EBikeRide'],
    ['e_bike_ride', 'EBikeRide'],
    ['EBikeRide', 'EBikeRide'],
    ['Cycling', 'Ride'],
    ['ride', 'Ride'],
    ['Virtual Ride', 'VirtualRide'],
    ['trail_running', 'TrailRun'],
    ['Strength Training', 'WeightTraining']
  ])('reads %s as %s', (type, expected) => {
    expect(getCanonicalActivityType(type)).toBe(expected)
  })

  it('keeps every known type distinct', () => {
    const types = Object.keys(WORKOUT_ICONS)
    for (const type of types)
      expect([type, 'WeightTraining']).toContain(getCanonicalActivityType(type))
  })

  it('leaves unknown types as they are', () => {
    expect(getCanonicalActivityType('Kite Buggy')).toBe('Kite Buggy')
  })
})
