import { describe, expect, it } from 'vitest'
import { hasFtpOfItsSport } from '../../../shared/workout-support-matrix'

describe('hasFtpOfItsSport (CW-1406)', () => {
  it.each([
    ['Ride', 'garmin', true],
    ['VirtualRide', 'strava', true],
    [null, 'garmin', true],
    ['Run', 'garmin', false],
    ['Hike', 'strava', false],
    ['Run', 'intervals', true]
  ])('%s from %s: %s', (type, source, expected) => {
    expect(hasFtpOfItsSport({ type, source })).toBe(expected)
  })
})
