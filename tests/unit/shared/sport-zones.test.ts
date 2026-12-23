import { describe, expect, it } from 'vitest'

import { buildHrZonesFromThreshold } from '../../../shared/sport-zones'

describe('buildHrZonesFromThreshold', () => {
  it('builds no zones without a threshold or max heart rate', () => {
    expect(buildHrZonesFromThreshold(null, null)).toEqual([])
    expect(buildHrZonesFromThreshold(null, 190)).toHaveLength(7)
  })
})
