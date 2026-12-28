import { describe, expect, it } from 'vitest'

import {
  reportActivityTypes,
  storedActivityTypes,
  getCanonicalActivityType,
  getWorkoutBadgeIcon,
  getWorkoutIcon,
  getWorkoutTone,
  WORKOUT_ICONS
} from '../../../../app/utils/activity-types'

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

  it.each(['Motorcycling', 'Horseback Riding'])('does not read %s as a ride', (type) => {
    expect(getWorkoutTone(type)).not.toBe('ride')
  })

  it('leaves unknown types as they are', () => {
    expect(getCanonicalActivityType('Kite Buggy')).toBe('Kite Buggy')
  })
})

describe('sport icons', () => {
  it.each([
    ['Ride', 'directions-bike', 'ride'],
    ['CYCLING', 'directions-bike', 'ride'],
    ['EBikeRide', 'directions-bike', 'ride'],
    ['VirtualRun', 'directions-run', 'run'],
    ['Trail Run', 'directions-run', 'run'],
    ['HALF_MARATHON', 'directions-run', 'run'],
    ['open_water_swimming', 'pool', 'water'],
    ['STRENGTH', 'fitness-center', 'strength'],
    ['Rest', 'bed', 'neutral'],
    ['BackcountrySki', 'nordic-walking', 'outdoor']
  ])('shows %s as %s in the %s color', (type, icon, tone) => {
    expect(getWorkoutIcon(type)).toBe(`i-material-symbols-${icon}-rounded`)
    expect(getWorkoutTone(type)).toBe(tone)
  })

  it('marks the indoor and the trail version', () => {
    expect(getWorkoutBadgeIcon('VirtualRide')).toBe('i-ph-monitor-fill')
    expect(getWorkoutBadgeIcon('TrailRun')).toBe('i-ph-mountains-fill')
    expect(getWorkoutBadgeIcon('Ride')).toBeUndefined()
  })

  it('falls back to one icon for an unknown or missing type', () => {
    expect(getWorkoutIcon('Kite Buggy')).toBe(getWorkoutIcon(undefined))
  })
})

it('looks for e-bike rides under the FIT sport name too', () => {
  expect(storedActivityTypes('EBikeRide')).toEqual(
    expect.arrayContaining(['EBikeRide', 'E_biking'])
  )
})

it('includes open water in swim reports and keeps a specific open water selection narrow', () => {
  expect(reportActivityTypes('Swim')).toEqual(expect.arrayContaining(['Swim', 'OpenWaterSwim']))
  expect(reportActivityTypes('OpenWaterSwim')).not.toContain('Swim')
})
