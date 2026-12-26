import { describe, expect, it } from 'vitest'

import {
  analyzePacingStrategy,
  calculateSplitPaceVariability
} from '../../../../server/utils/pacing'

describe('pacing from splits alone', () => {
  it('measures the variability in meters per second, as for a recording', () => {
    const splits = [{ paceSeconds: 300 }, { paceSeconds: 360 }]
    expect(calculateSplitPaceVariability(splits)).toBeCloseTo((1000 / 300 - 1000 / 360) / 2)
    expect(calculateSplitPaceVariability(splits.slice(1))).toBeNull()
  })

  it('gives no grade for a single split', () => {
    const result = analyzePacingStrategy([{ distance: 1000, paceSeconds: 300 }])
    expect(result.strategy).toBe('insufficient_data')
    expect(result).not.toHaveProperty('evenness')
  })
})
