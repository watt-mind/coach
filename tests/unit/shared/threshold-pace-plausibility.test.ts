import { describe, expect, it } from 'vitest'
import { isImplausibleThresholdPace } from '../../../shared/threshold-pace-plausibility'

describe('threshold pace plausibility', () => {
  it.each([
    ['swim', { types: ['Swim'] }, 3],
    ['open water swim', { types: ['OpenWaterSwim'] }, 3],
    ['run', { types: ['Run'] }, 7],
    ['trail run', { types: ['TrailRun'] }, 7],
    ['default', { isDefault: true, types: [] }, 7]
  ])('flags a %s profile only above its bound', (_name, profile, bound) => {
    expect(isImplausibleThresholdPace({ ...profile, thresholdPace: bound })).toBe(false)
    expect(isImplausibleThresholdPace({ ...profile, thresholdPace: bound + 0.01 })).toBe(true)
  })

  it.each([null, undefined, 0])('accepts an empty value (%s)', (thresholdPace) => {
    expect(isImplausibleThresholdPace({ types: ['Swim'], thresholdPace })).toBe(false)
  })

  it('leaves other sports alone', () => {
    expect(isImplausibleThresholdPace({ types: ['Ride'], thresholdPace: 12 })).toBe(false)
  })
})
