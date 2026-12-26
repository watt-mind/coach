import { describe, expect, it } from 'vitest'
import { hasPowerStream, hasPowerSummary, usesPower } from '../../../shared/power-use'

describe('usesPower', () => {
  it('is false for a runner without a power meter', () => {
    expect(usesPower({ hasPowerData: false, ftp: null, profiles: [{ types: ['Run'] }] })).toBe(
      false
    )
    expect(usesPower({ hasPowerData: false })).toBe(false)
  })

  it.each([
    ['power data', { hasPowerData: true }],
    ['an FTP', { hasPowerData: false, ftp: 250 }],
    ['an FTP in a sport profile', { hasPowerData: false, profiles: [{ ftp: 300 }] }],
    ['a cycling profile', { hasPowerData: false, profiles: [{ types: ['Run', 'VirtualRide'] }] }]
  ])('is true with %s', (_name, athlete) => {
    expect(usesPower(athlete)).toBe(true)
  })
})

it('does not take zeros for readings of a power meter', () => {
  expect(hasPowerSummary({ averageWatts: 0, normalizedPower: null })).toBe(false)
  expect(hasPowerSummary({ normalizedPower: 210 })).toBe(true)
  expect(hasPowerStream([0, 0])).toBe(false)
  expect(hasPowerStream([0, 180])).toBe(true)
  expect(hasPowerStream(undefined)).toBe(false)
})
