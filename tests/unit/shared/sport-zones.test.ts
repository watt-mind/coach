import { describe, expect, it } from 'vitest'

import { buildHrZonesFromThreshold } from '../../../shared/sport-zones'

describe('buildHrZonesFromThreshold', () => {
  it('builds no zones without a threshold or max heart rate', () => {
    expect(buildHrZonesFromThreshold(null, null)).toEqual([])
    expect(buildHrZonesFromThreshold(null, 190)).toHaveLength(7)
  })
})

it('keeps seven contiguous bands when max HR is close to threshold', () => {
  const zones = buildHrZonesFromThreshold(175, 180)
  expect(zones).toHaveLength(7)
  let min = 0
  for (const zone of zones) {
    expect(zone.min).toBe(min)
    expect(zone.max).toBeGreaterThanOrEqual(min)
    min = zone.max + 1
  }
  expect(min).toBe(181)
})
